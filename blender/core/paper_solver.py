"""
Clean-room Python/NumPy parity port of @plinth/physics PaperChainSolver.
Generates physically admissible 6-pose manifolds for Blender Cycles baking.
"""

from __future__ import annotations

import math
import numpy as np


def _clamp(x: float, lo: float, hi: float) -> float:
    return lo if x < lo else (hi if x > hi else x)


def _lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def sample_section_center(rows: np.ndarray, q: float) -> tuple[float, float]:
    """Binary-search interpolation of centerline (cy, cz) from 10-col rows."""
    qs = rows[:, 0]
    idx = int(np.searchsorted(qs, q, side="right")) - 1
    lo = max(0, min(len(rows) - 2, idx))
    hi = lo + 1
    span = float(qs[hi] - qs[lo])
    t = _clamp((q - float(qs[lo])) / span, 0.0, 1.0) if span > 1e-15 else 0.0
    cy = _lerp(float(rows[lo, 5]), float(rows[hi, 5]), t)
    cz = _lerp(float(rows[lo, 6]), float(rows[hi, 6]), t)
    return cy, cz


class PaperSolverPy:
    """Reduced-coordinate inextensible folded strip solver (clamped-pinned parity)."""

    def __init__(self, rows: np.ndarray, bed: np.ndarray, cfg: dict):
        self.rows = np.asarray(rows, dtype=np.float64)
        self.bed = np.asarray(bed, dtype=np.float64)
        self.cfg = cfg

        self.nodes_q = np.asarray(cfg["nodesQ"], dtype=np.float64)
        crease_qs = cfg["creaseQs"]
        self.n = len(self.nodes_q) - 1
        self.is_crease = np.array(
            [any(abs(float(q) - float(cq)) < 1e-3 for cq in crease_qs) for q in self.nodes_q],
            dtype=bool,
        )

        self.rest_y = np.zeros(self.n + 1, dtype=np.float64)
        self.rest_z = np.zeros(self.n + 1, dtype=np.float64)
        for i, q in enumerate(self.nodes_q):
            cy, cz = sample_section_center(self.rows, float(q))
            self.rest_y[i] = cy
            self.rest_z[i] = cz

        dy0 = np.diff(self.rest_y)
        dz0 = np.diff(self.rest_z)
        self.length = np.hypot(dy0, dz0)
        self.base = np.arctan2(dz0, dy0)
        self.rest_cos = dy0 / self.length
        self.rest_sin = dz0 / self.length

        stiff = cfg["stiffness"]
        gsm = float(stiff["refGsm"])
        areal_density = gsm / 1000.0
        width = float(cfg["sheetWidthM"])

        self.mass = self.length * width * areal_density
        self.k = np.zeros(self.n, dtype=np.float64)
        self.damping = np.zeros(self.n, dtype=np.float64)
        for i in range(self.n):
            if i == 0:
                self.k[i] = float(stiff["rootNmPerRad"])
                self.damping[i] = float(stiff["rootDamping"])
            elif self.is_crease[i]:
                self.k[i] = float(stiff["creaseNmPerRad"])
                self.damping[i] = float(stiff["creaseDamping"])
            else:
                self.k[i] = float(stiff["panelNmMPerRad"]) / self.length[i]
                self.damping[i] = float(stiff["panelDamping"])

        self.distal = np.zeros(self.n, dtype=np.float64)
        tail = 0.0
        for i in range(self.n - 1, -1, -1):
            self.distal[i] = tail + 0.5 * self.mass[i]
            tail += self.mass[i]

        self.ang = np.zeros(self.n, dtype=np.float64)
        self.vel = np.zeros(self.n, dtype=np.float64)
        self.y = np.zeros(self.n + 1, dtype=np.float64)
        self.z = np.zeros(self.n + 1, dtype=np.float64)
        self.dy = np.zeros(self.n, dtype=np.float64)
        self.dz = np.zeros(self.n, dtype=np.float64)
        self.grip: dict | None = None
        self.L = np.eye(self.n, dtype=np.float64)

        contact = cfg["contact"]
        reg_min, reg_max = contact["regionRangeQ"]
        self.probes: list[dict] = []
        for row in self.rows:
            q = float(row[0])
            if q < reg_min or q > reg_max:
                continue
            seg = self.locate_segment(q)
            cy, cz = float(row[5]), float(row[6])
            relief = max(0.0, self.floor_at(cy) - cz + float(contact["reliefBiasM"]))
            self.probes.append(
                {
                    "q": q,
                    "seg": seg,
                    "dy": cy - self.rest_y[seg],
                    "dz": cz - self.rest_z[seg],
                    "relief": relief,
                    "y": cy,
                    "z": cz,
                }
            )

        self.self_pairs: list[tuple[list[dict], list[dict], int]] = []
        for a0, a1, b0, b1, sign in contact["selfPairsQ"]:
            pts = [p for p in self.probes if a0 < p["q"] < a1]
            edges = [p for p in self.probes if b0 < p["q"] < b1]
            if pts and len(edges) > 1:
                self.self_pairs.append((pts, edges, int(sign)))

        self.forward()

    def reset(self) -> None:
        self.ang.fill(0.0)
        self.vel.fill(0.0)
        self.grip = None
        self.forward()

    def forward(self) -> None:
        cy = float(self.rest_y[0])
        cz = float(self.rest_z[0])
        for i in range(self.n):
            self.y[i] = cy
            self.z[i] = cz
            angle = self.base[i] + self.ang[i]
            d_y = self.length[i] * math.cos(angle)
            d_z = self.length[i] * math.sin(angle)
            self.dy[i] = d_y
            self.dz[i] = d_z
            cy += d_y
            cz += d_z
        self.y[self.n] = cy
        self.z[self.n] = cz

    def locate_segment(self, q: float) -> int:
        i = 0
        while i < self.n - 1 and self.nodes_q[i + 1] < q:
            i += 1
        return i

    def locate(self, q: float) -> tuple[int, float]:
        i = self.locate_segment(q)
        span = float(self.nodes_q[i + 1] - self.nodes_q[i])
        t = _clamp((q - float(self.nodes_q[i])) / span, 0.0, 1.0) if span > 1e-15 else 0.0
        return i, t

    def flex_offset(self, q: float, seg: int) -> tuple[float, float]:
        fz = self.cfg["flexZone"]
        if q <= fz["startQ"] or q >= fz["endQ"]:
            return 0.0, 0.0
        j = seg if abs(q - self.nodes_q[seg]) < abs(q - self.nodes_q[seg + 1]) else seg + 1
        if j == 0 or j >= self.n:
            return 0.0, 0.0
        radius = float(fz["creaseRadiusM"] if self.is_crease[j] else fz["panelRadiusM"])
        dist = abs(q - float(self.nodes_q[j])) * float(self.cfg["foldPitchM"])
        if dist >= radius:
            return 0.0, 0.0
        l_idx, r_idx = j - 1, j
        u = 1.0 - dist / radius
        fac = 0.25 * radius * u * u
        oy = fac * ((self.dy[r_idx] / self.length[r_idx] - self.rest_cos[r_idx]) - (self.dy[l_idx] / self.length[l_idx] - self.rest_cos[l_idx]))
        oz = fac * ((self.dz[r_idx] / self.length[r_idx] - self.rest_sin[r_idx]) - (self.dz[l_idx] / self.length[l_idx] - self.rest_sin[l_idx]))
        return oy, oz

    def sample(self, q: float) -> tuple[float, float, float]:
        cy, cz = sample_section_center(self.rows, q)
        if q <= self.cfg["clampEndQ"]:
            return cy, cz, 0.0
        i = self.locate_segment(q)
        ry = cy - float(self.rest_y[i])
        rz = cz - float(self.rest_z[i])
        a = float(self.ang[i])
        c, s = math.cos(a), math.sin(a)
        fx, fz = self.flex_offset(q, i)
        return (
            float(self.y[i]) + c * ry - s * rz + fx,
            float(self.z[i]) + s * ry + c * rz + fz,
            a,
        )

    def vertex(self, q: float, x: float, y: float, z: float) -> tuple[float, float, float]:
        if q <= self.cfg["clampEndQ"]:
            return x, y, z
        i = self.locate_segment(q)
        a = float(self.ang[i])
        c, s = math.cos(a), math.sin(a)
        ry = y - float(self.rest_y[i])
        rz = z - float(self.rest_z[i])
        fx, fz = self.flex_offset(q, i)
        return (
            x,
            float(self.y[i]) + c * ry - s * rz + fx,
            float(self.z[i]) + s * ry + c * rz + fz,
        )

    def grab(self, q: float) -> tuple[float, float]:
        q0, q1 = self.cfg["drag"]["qRange"]
        cq = _clamp(q, float(q0), float(q1))
        py, pz, _ = self.sample(cq)
        self.grip = {"q": cq, "y": py, "z": pz}
        return py, pz

    def target(self, y: float, z: float) -> None:
        if self.grip is not None:
            self.grip["y"] = y
            self.grip["z"] = z

    def release(self) -> None:
        self.grip = None

    def _solve_cholesky(self, rhs: np.ndarray) -> np.ndarray:
        y = np.linalg.solve(self.L, rhs)
        return np.linalg.solve(self.L.T, y)

    def _derivatives(self, seg: int, t: float) -> tuple[np.ndarray, np.ndarray]:
        jy = np.zeros(self.n, dtype=np.float64)
        jz = np.zeros(self.n, dtype=np.float64)
        for j in range(self.n):
            w = 1.0 if j < seg else (t if j == seg else 0.0)
            jy[j] = -w * self.dz[j]
            jz[j] = w * self.dy[j]
        return jy, jz

    def _project_endpoint(self, vec: np.ndarray, ey: float, ez: float) -> np.ndarray:
        jy, jz = self._derivatives(self.n, 0.0)
        iy = self._solve_cholesky(jy)
        iz = self._solve_cholesky(jz)
        yy = float(np.dot(jy, iy))
        yz = float(np.dot(jy, iz))
        zz = float(np.dot(jz, iz))
        det = yy * zz - yz * yz
        if det < 1e-16:
            return vec
        by = ey - float(np.dot(jy, vec))
        bz = ez - float(np.dot(jz, vec))
        ly = (zz * by - yz * bz) / det
        lz = (yy * bz - yz * by) / det
        return vec + iy * ly + iz * lz

    def _pin(self) -> None:
        for _ in range(4):
            ey = float(self.rest_y[self.n] - self.y[self.n])
            ez = float(self.rest_z[self.n] - self.z[self.n])
            if math.hypot(ey, ez) < 1e-11:
                break
            delta = self._project_endpoint(np.zeros(self.n, dtype=np.float64), ey, ez)
            self.ang += delta
            self.forward()

    def floor_at(self, y: float) -> float:
        if len(self.bed) < 2:
            return -1e9
        if y < self.bed[0, 0] - 0.001 or y > self.bed[-1, 0] + 0.001:
            return float(self.cfg["contact"]["offBedFloorM"])
        idx = int(np.searchsorted(self.bed[:, 0], y, side="right"))
        idx = max(1, min(len(self.bed) - 1, idx))
        y0, z0 = float(self.bed[idx - 1, 0]), float(self.bed[idx - 1, 1])
        y1, z1 = float(self.bed[idx, 0]), float(self.bed[idx, 1])
        span = y1 - y0
        t = _clamp((y - y0) / span, 0.0, 1.0) if span > 1e-15 else 0.0
        return _lerp(z0, z1, t) + float(self.cfg["contact"]["floorClearanceM"])

    def _find_worst_contact(self, threshold: float) -> dict | None:
        contact = self.cfg["contact"]
        worst = threshold
        found = None
        for item in self.probes:
            seg = item["seg"]
            a = float(self.ang[seg])
            c, s = math.cos(a), math.sin(a)
            item["y"] = float(self.y[seg]) + c * item["dy"] - s * item["dz"]
            item["z"] = float(self.z[seg]) + s * item["dy"] + c * item["dz"]
            gap = item["z"] - (self.floor_at(item["y"]) - item["relief"])
            if gap < worst:
                worst = gap
                found = {"gap": gap, "a": item, "ny": 0.0, "nz": 1.0}

        min_dq = float(contact["minPairDeltaQ"])
        self_clr = float(contact["selfClearanceM"])
        for pts, edges, sign in self.self_pairs:
            for item in pts:
                for j in range(1, len(edges)):
                    ea, eb = edges[j - 1], edges[j]
                    dy = eb["y"] - ea["y"]
                    if abs(item["q"] - ea["q"]) < min_dq or abs(dy) < 1e-7:
                        continue
                    f = (item["y"] - ea["y"]) / dy
                    if f < 0.0 or f > 1.0:
                        continue
                    dz = eb["z"] - ea["z"]
                    sl = dz / dy
                    nz = 1.0 / math.sqrt(1.0 + sl * sl)
                    ny = -sl * nz
                    gap = sign * (item["z"] - (ea["z"] + f * dz)) * nz - self_clr
                    if gap < worst:
                        worst = gap
                        found = {
                            "gap": gap,
                            "a": item,
                            "b": ea,
                            "c": eb,
                            "f": f,
                            "ny": sign * ny,
                            "nz": sign * nz,
                        }
        return found

    def _contact_jac(self, hit: dict, ny: float, nz: float) -> np.ndarray:
        out = np.zeros(self.n, dtype=np.float64)

        def add_pt(item: dict, weight: float) -> None:
            seg = item["seg"]
            for j in range(seg):
                out[j] += weight * (-ny * self.dz[j] + nz * self.dy[j])
            out[seg] += weight * (
                -ny * (item["z"] - self.z[seg]) + nz * (item["y"] - self.y[seg])
            )

        add_pt(hit["a"], 1.0)
        if "b" in hit:
            add_pt(hit["b"], hit["f"] - 1.0)
            add_pt(hit["c"], -hit["f"])
        return out

    def _apply_contact_impulse(self, hit: dict, h: float) -> None:
        contact = self.cfg["contact"]
        jn = self._contact_jac(hit, hit["ny"], hit["nz"])
        imp = self._project_endpoint(self._solve_cholesky(jn), 0.0, 0.0)
        w = float(np.dot(jn, imp))
        if w < 1e-12:
            return
        push = min(-hit["gap"] + float(contact["pushSlopM"]), float(contact["maxPushM"])) / w
        self.ang += push * imp
        speed = float(np.dot(jn, self.vel))
        normal_imp = max(0.0, -speed / w)
        self.vel += normal_imp * imp

        mu = float(contact["frictionMu"])
        if mu > 0.0:
            jt = self._contact_jac(hit, hit["nz"], -hit["ny"])
            impt = self._project_endpoint(self._solve_cholesky(jt), 0.0, 0.0)
            wt = float(np.dot(jt, impt))
            cap = mu * (normal_imp + push / h)
            if wt > 1e-12 and cap > 0.0:
                t_imp = _clamp(-float(np.dot(jt, self.vel)) / wt, -cap, cap)
                self.vel += t_imp * impt
        self.forward()

    def step(self, h: float) -> None:
        self.forward()
        n = self.n
        stiff = self.cfg["stiffness"]
        drag = self.cfg["drag"]
        contact = self.cfg["contact"]
        g_acc = float(self.cfg["gravityMps2"])

        A = np.zeros((n, n), dtype=np.float64)
        b = np.zeros(n, dtype=np.float64)
        drag_fac = 1.0 + h * float(stiff["linearAirDrag"])

        for i in range(n):
            b[i] = h * (-g_acc * self.distal[i] * (self.dy[i] - self.length[i] * self.rest_cos[i]))
            for j in range(n):
                kk = max(i, j)
                eff_m = self.distal[kk] - self.mass[kk] / 6.0 if i == j else self.distal[kk]
                m = eff_m * (self.dy[i] * self.dy[j] + self.dz[i] * self.dz[j])
                A[i, j] = m * drag_fac
                vj = self.vel[j]
                b[i] += m * vj + h * eff_m * (-self.dz[i] * self.dy[j] + self.dy[i] * self.dz[j]) * vj * vj

        for i in range(n):
            prev = i - 1
            d = self.ang[i] - (self.ang[prev] if prev >= 0 else 0.0)
            ki = self.k[i]
            c = h * self.damping[i] + h * h * ki
            A[i, i] += c
            b[i] -= h * ki * d
            if prev >= 0:
                A[prev, prev] += c
                A[prev, i] -= c
                A[i, prev] -= c
                b[prev] += h * ki * d

        if self.grip is not None:
            gi, gt = self.locate(self.grip["q"])
            py, pz, _ = self.sample(self.grip["q"])
            jy, jz = self._derivatives(gi, gt)
            max_f = float(drag["maxForceN"])
            ks = float(drag["springStiffness"])
            fy = _clamp((self.grip["y"] - py) * ks, -max_f, max_f)
            fz = _clamp((self.grip["z"] - pz) * ks, -max_f, max_f)
            b += h * (jy * fy + jz * fz)
            grip_tan = h * float(drag["springDamping"]) + h * h * ks
            A += grip_tan * (np.outer(jy, jy) + np.outer(jz, jz))

        # Ensure strict SPD before NumPy Cholesky
        A = 0.5 * (A + A.T)
        A[np.diag_indices(n)] += 1e-16
        self.L = np.linalg.cholesky(A)
        sol = self._solve_cholesky(b)
        sol = self._project_endpoint(
            sol,
            (float(self.rest_y[n]) - float(self.y[n])) / h,
            (float(self.rest_z[n]) - float(self.z[n])) / h,
        )

        prev_ang = self.ang.copy()
        max_v = float(stiff["maxAngularVelRadS"])
        self.vel = np.clip(sol, -max_v, max_v)
        self.ang += h * self.vel
        self.forward()
        self._pin()

        trig = float(contact["triggerGapM"])
        hit = self._find_worst_contact(trig)
        for _ in range(int(contact["maxIterations"])):
            if hit is None:
                break
            self._apply_contact_impulse(hit, h)
            self._pin()
            hit = self._find_worst_contact(trig)

        bt_trig = float(contact["backtrackTriggerGapM"])
        bt_steps = int(contact["backtrackSteps"])
        if hit is not None and hit["gap"] < bt_trig and bt_steps > 0:
            proposed = self.ang.copy()
            lo, hi = 0.0, 1.0
            safe_gap = bt_trig * 0.85
            for _ in range(bt_steps):
                mid = 0.5 * (lo + hi)
                self.ang = prev_ang + (proposed - prev_ang) * mid
                self.forward()
                self._pin()
                inv = self._find_worst_contact(safe_gap)
                if inv is not None and inv["gap"] < safe_gap:
                    hi = mid
                else:
                    lo = mid
            self.ang = prev_ang + (proposed - prev_ang) * lo
            self.vel *= lo
            self.forward()
            self._pin()

    def evaluate_pose_rows(self) -> np.ndarray:
        """Return (len(rows), 9) array of [lx, ly, lz, cx, cy, cz, rx, ry, rz]."""
        out = np.zeros((len(self.rows), 9), dtype=np.float64)
        for idx, row in enumerate(self.rows):
            q = float(row[0])
            for c_idx, base_col in enumerate((1, 4, 7)):
                vx, vy, vz = self.vertex(
                    q,
                    float(row[base_col]),
                    float(row[base_col + 1]),
                    float(row[base_col + 2]),
                )
                out[idx, c_idx * 3 + 0] = vx
                out[idx, c_idx * 3 + 1] = vy
                out[idx, c_idx * 3 + 2] = vz
        return out

    def max_link_length_error_m(self) -> float:
        actual = np.hypot(np.diff(self.y), np.diff(self.z))
        return float(np.max(np.abs(actual - self.length)))

    def max_penetration_m(self) -> float:
        hit = self._find_worst_contact(0.0)
        return float(-hit["gap"]) if hit is not None and hit["gap"] < 0.0 else 0.0
