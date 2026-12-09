# plinth — 오픈소스 실시간 3D 건축 목업 시리즈 설계서 (`PLAN.md`)

> **단계 1 산출물 (검토용 설계서)** — 본 문서는 모노레포 구조, `stage.json` 매니페스트 스키마, `rig/model.json` 데이터 계약, 그리고 `01-hanging-stand` · `02-gallery-triptych`를 자동 베이크하는 `blender/bake_stage.py`의 기술 명세를 확정한다. 본 설계서 검토·승인 후 2단계(모노레포 스캐폴드)부터 구현을 시작한다.

---

## 1. 프로젝트 개요 및 검증된 로컬 환경

### 1.1 목표
`plinth`는 디자이너·독립출판 제작자가 브라우저에 자기 아트워크(`PNG`/`JPG`/`WebP`)를 드래그&드롭하기만 하면, **Blender Cycles 실사 콘크리트 갤러리 조명**과 **비신장성(inextensible) 종이 물리**가 60fps로 살아 움직이는 오픈소스(MIT) 3D 목업 플랫폼이다. 단일 하드코딩 데모가 아니라 **공용 엔진 + 자동 Cycles 베이커 + 플러그인형 스테이지(Stage) 시리즈**로 설계하며, UI 없는 4K PNG 스틸 및 결정론적 60fps WebM 데모를 1클릭으로 추출해 X(트위터) 및 포트폴리오에 공유할 수 있다.

### 1.2 로컬 개발·베이크 환경 실측 결과
| 항목 | 확인된 사양 | 설계 반영 사항 |
| --- | --- | --- |
| OS / Shell | Windows (PowerShell 5.1) | 크로스플랫폼 실행 래퍼 `scripts/bake.mjs` 제공 |
| Blender | `Blender 5.2.2 LTS` (`C:\Program Files\Blender Foundation\Blender 5.2\blender.exe`) | `PATH` 미등록 상태 → `BLENDER_BIN` 환경변수 → `PATH` → 기본 설치 경로 순 자동 탐색 |
| Blender Python | Python `3.13.13`, `numpy 2.3.4` 내장 (`PIL` 미포함) | 아틀라스 타일링·거터 딜레이션·제곱근 압축을 외부 패키지 없이 순수 `numpy` + `bpy.data.images`로 구현 |
| WebP 출력 | Blender 네이티브 `WEBP` 지원 (`file_format = 'WEBP'`, `quality` 0–100) | Blender 5.2에 `use_lossless` 속성 없음(`quality = 100`이 무손실). 선형 조도 아틀라스는 임시 Export 씬의 `color_management = 'OVERRIDE'`, `view_transform = 'Raw'`로 저장 |
| GPU / Cycles | `NVIDIA GeForce RTX 3070` (`OPTIX`, `CUDA` 사용 가능) | Blender 5.2에서 `compute_device_type`의 `bl_rna` enum이 동적으로 `[]` 반환 → `OPTIX → CUDA → HIP → METAL → CPU` 순 `try/except` 캐스케이드 + GPU OIDN(`RGB_ALBEDO_NORMAL`) |
| 색관리 / 노드 API | 기본 `view_transform = 'AgX'`, `look = 'None'`; `'AgX'`, `'Standard'`, `'Raw'` 설정 정상 | `World.use_nodes` / `Material.use_nodes`는 6.0 제거 예정 경고 발생 → `if block.node_tree is None: block.use_nodes = True` 가드 적용 |
| Node / 패키지 관리자 | Node.js `v24.16.0`, npm `11.13.0`, Git `2.54.0`, `ffmpeg` 확인 | 전역 `pnpm` shim이 `MODULE_NOT_FOUND`로 손상됨 → 표준 **npm workspaces** 채택 |

---

## 2. 레퍼런스 구조 분석 및 5대 결함 개선 매트릭스

### 2.1 클린룸 아키텍처 분리 분석
내부 검토용 레퍼런스 사이트 및 참고 드라이브 폴더의 3개 코어 모듈(데스크톱/모바일 버전 diff = 0줄 확인)을 수식·렌더링 원리 관점에서만 분석하고, 저작권이 있는 에셋·메시·브랜드 상수는 단 1바이트도 가져오지 않는다.

- **기존 물리 모듈 (`paper-mechanics.mjs`) → `@plinth/physics`**
  - `(y, z)` 수직 단면의 절대 링크 각도를 일반화 좌표(`Float64Array`)로 두고 링크 길이를 구조 상수로 고정해 비신장성을 유지한다.
  - 일관 막대 관성(`distal[k] - mass[k] / 6`)으로 구성된 대칭 양정치 질량 행렬을 인플레이스 Cholesky 분해로 암시적 적분하고, 정지 포즈의 중력 레버암을 감산해 접힘선 프리로드를 보존한다.
  - `flexOffset` 이차 탄젠트 적분 필렛, Schur 보수 기반 끝점 핀(`endpoint`/`pin`), 조각선형 받침대(`bed`) 및 자기접촉(`outgoing`/`returning`)에 대한 쿨롱 건식 마찰 임펄스(`μ = 0.34`)와 8회 이분탐색 백트래킹, 감쇠 횡방향 비틀림(`twist`/`spin`)을 사용한다.
- **기존 스튜디오 셰이더 모듈 (`paper-studio.mjs`) → `@plinth/stage-runtime`**
  - Blender 투영 행렬(`lens`, `roomLens`)로 정적 건축 셸에 뷰티/와이드 플레이트를 투영하고, 동적 시트에는 3×2 6-포즈 제곱근 압축 선형 조도 아틀라스(`RGBA8` → `a * a` 복원)를 4개 중첩 수직 구간 소프트맥스 가중치(`poseWeights`)로 블렌딩한다.
  - CPU(기준 6포즈 → 정점 속성 `referenceA`, `referenceB`)와 버텍스 셰이더(실시간 포즈) 양쪽에서 유한폭 2D 반구 가시성(`visibility()`)과 3-방향 프록시 광원 해석적 잔차(`residual`)를 계산해 포즈 간 틈을 보정한다.
  - 받침대 위 그림자는 `unshadowed` + 3×2 `receivers` 아틀라스로 합성하고, 접지 스택 측면은 화면 공간 주파수(`dFdx`/`dFdy`) 기반 `edges` 2중 대역폭 아틀라스로 모아레를 억제한다.
- **기존 전환 컨트롤러 (`photo-paper.mjs`) → `StageController` / `IdleLoop`**
  - 인터섹션·가시성 감지와 리사이즈 대응 개념만 취하고, 특정 포트폴리오 리더 DOM 결합과 유휴 상시 `rAF` 루프는 제거해 스튜디오·임베드 공용 컨트롤러로 재설계한다.
- **별개 계보 3링 바인더 레퍼런스 (Blender 4.5 / GLB)**
  - 웹 `model.json` 및 `01-hanging-stand` · `02-gallery-triptych`와는 완전히 분리된 별개 계보다. 향후 7단계 이후 `stages/05-ring-binder/` 확장 시 표준 3링 바인더의 비례·리깅 개념만 클린룸 절차 메시로 참고하며, 원본 `.blend`/`.glb` 바이너리나 텍스처는 저장소에 일절 포함하지 않는다.

### 2.2 기존 구현의 5대 결함 및 개선 매트릭스

| # | 기존 결함 | `plinth` 개선 설계 | 검증 기준 |
| --- | --- | --- | --- |
| 1 | **유휴 CPU/GPU 낭비**: 정지 상태에서도 상시 기류와 120Hz 물리·`bufferSubData`를 무한 실행 | `breeze.defaultEnabled = false`. 속도·드리프트가 임계치(`angularVelEps = 1e-4 rad/s`, `twistVelEps = 1e-4 rad/s`, `cornerVelEps = 1e-5 m/s`, `positionDriftEpsM = 2e-6 m`) 이하로 `settleDurationS = 0.35 s` 유지되면 속도 0 스냅 + 마지막 1프레임 플러시 후 `isSleeping = true` 전환, `rAF` 및 `bufferSubData` 완전 중단(0% CPU). 포인터 조작·키보드 넛지·Breeze·카메라 전환·리사이즈·녹화·컨텍스트 복구 시 즉시 `wake()`; 아트워크/틴트 교체는 물리 기상 없이 단일 더티 리페인트 1회 수행. | Playwright 유휴 측정 `rAF` 호출 `0회/초` |
| 2 | **과다 전송 용량 (17.4 MB)** | 스테이지별 경량 WebP 압축 + 5~6자리 양자화 `rig/model.json` + 기본 데모 아트워크 클라이언트 절차 생성(0 B). | 스테이지당 초기 전송량 `< 2.5 MB` (목표 `0.4–1.3 MB`) |
| 3 | **하드코딩 상수 난립**: 고정 패널 피치, 하단 접촉 시작 `q`, 반폭 `0.05`, 6단 고정 루프, 조도 배율, `400×151`/`960×400` 타일 치수, 한글 메시명 문자열 판별, 고정 3광원 방향 | 모든 물리·카메라·아틀라스·조명 상수를 `stage.json`으로 이관. GLSL 셰이더에 `#define FOLD_COUNT`, `RAIL_SAMPLE_COUNT`, `POSE_COUNT`, `ZONE_COUNT` 매크로 주입. 씬 프록시 메시는 명시적 `role: "room" \| "fixture" \| "frame"` 열거형으로 구분. | 런타임 코드 내 스테이지 전용 매직 넘버 0건 |
| 4 | **아트워크 교체 불가 및 뒷면 반전**: 정적 사전 베이크 잉크 아틀라스 고정, 뒷면 단색 처리 | Cycles 조도 아틀라스를 순백 중립 종이(`albedo = 1.0`)로 베이크하고 런타임 선형 색공간에서 `reflected = base * shade + subtlePaperSpec` 합성. 앞면(`face: "front"`)·뒷면(`face: "back"`) 슬롯 아틀라스를 완전 분리하고 뒷면 가로 UV를 `u_back = 1.0 - st.x`로 매핑해 텍스트 거울 반전 방지. `cover` / `contain` / `paper-margin` 및 원본 `ImageBitmap` 캐시 제공. | 앞/뒷면 테스트 시트 가독성 및 3종 핏 모드 캡처 검증 |
| 5 | **접근성·폴백 미흡**: `prefers-reduced-motion` 시 캔버스 숨김, 키보드 조작 부재 | `prefers-reduced-motion: reduce` 시 `rAF` 정지 + pose-0 정지본 출력(WebGL2 미지원 시에도 `fallback2d` 투영 좌표로 HTML5 2D Canvas 위에서 `studio.webp`에 사용자 아트워크를 직접 합성). `webglcontextlost`/`restored` 시 업로드 소스 보존 + 자동 복구. 키보드 조작(`Arrow`, `Shift+Arrow`, `1–6`, `[`/`]`, `Space`, `R`, `B`) + `aria-live` 안내. | Reduced-motion 및 컨텍스트 유실 복구 E2E 통과 |

---

## 3. 이론적·논문적 근거와 코드 구현 매핑

| 논문 | 적용 구분 | `plinth` 내 구체적 구현 위치 및 수식 |
| --- | --- | --- |
| **Wolf, Cornillère, & Sorkine-Hornung (Eurographics 2021)** — [Physically-based Book Simulation with Freeform Developable Surfaces](https://igl.ethz.ch/projects/book-simulation/) | **직접 구현** | `packages/physics/src/chain-solver.ts`: 2D 단면 중심선(스택·체결부) 솔버와 3D 가전개 활성 시트(횡방향 모선 + 비틀림 모드)를 분리하는 하이브리드 구조로 데스크톱·모바일 60fps 확보. |
| **Grinspun, Hirani, Desbrun, & Schröder (SCA 2003)** — [Discrete Shells](https://ins.uni-bonn.de/media/public/courses/SS17/selected-topics-in-science-and-technology/script.pdf) | **직접 구현** | `packages/physics/src/chain-solver.ts`: 인접 링크 이면각 차분 $d_i = \theta_i - \theta_{i-1}$의 암시적 굽힘 복원 토크와 접힘선 감쇠 모델링. 평량(GSM `60–300`)에 따라 면밀도 $\rho_A = \text{gsm} / 1000$, 굽힘 강성 $k(\text{gsm}) = k_{\text{ref}} \cdot (W / W_{\text{ref}}) \cdot (\text{gsm} / \text{refGsm})^{2.6}$, 감쇠 $c(\text{gsm}) \propto \sqrt{m \cdot k}$로 스케일링해 전 구간 안정 감쇠비 $\zeta$ 유지. |
| **Bergou, Wardetzky, Harmon, Zorin, & Grinspun (SGP 2006)** — [A Quadratic Bending Model for Inextensible Surfaces](https://cims.nyu.edu/gcl/papers/bergou2006qbm.pdf) | **이론적 정식화 근거** | 비신장(등거리) 변형 하에서 굽힘 에너지가 기준 형상 곡률에 대한 이차 형태(상수 강성 행렬)로 근사 가능함을 근거로 삼아, 매 스텝 행렬 조립 시 상수 이면각 강성 계수를 Cholesky 대각·부대각 블록에 직접 가산. |
| **Stein, Grinspun, & Crane (SIGGRAPH 2018)** — [Developability of Triangle Meshes](https://odedstein.com/projects/developability/) | **이론적 불변량 / 기하 적용** | `chain-solver.ts` 및 `blender/stages/hanging_stand.py`: 횡방향 직선 모선(ruling lines)을 따라 시트 폭을 아핀 압출하고, `flexOffset(q, i)` 이차 탄젠트 필렛으로 유한 반경 곡률을 국소화해 고무 같은 가우스 곡률 늘어짐과 UV 왜곡을 차단. |
| **Narain, Pfaff, & O'Brien (SIGGRAPH 2013)** — [Folding and Crumpling Adaptive Sheets](https://objf.ai/papers/Narain-FCA-2013-07/Narain-FCA-2013-07.pdf) | **직접 구현** | `blender/stages/hanging_stand.py`: 모든 정수 접힘선($q \in \{0, 1, \dots, \text{foldCount}\}$)에 엣지 루프를 정확히 정렬하고, 접힘선 인접부에 비균등 코사인/거듭제곱 간격(패널당 24행, 총 145행)을 배치해 bend-locking과 각진 실루엣 음영 제거. |
| **Macklin, Müller, & Chentanez (MiG 2016)** — [XPBD: Position-Based Simulation of Compliant Constrained Dynamics](https://matthias-research.github.io/pages/publications/XPBD.pdf) | **직접 구현** | `packages/physics/src/chain-solver.ts`: 컴플라이언스 $\tilde{\alpha} = \alpha / h^2$ 기반 타임스텝 독립적 제약 투영으로 `01-hanging-stand`의 횡방향 비틀림(`clamped-envelope`) 및 향후 `03-softcover-zine` · `04-pinned-poster`의 자유 코너 들림/컬(`free-corner`) 안정화. |

---

## 4. 시리즈 확장형 모노레포 디렉토리 구조 (`plinth/`)

패키지 관리자는 Node 24 기본 **npm workspaces**(`"workspaces": ["packages/*", "apps/*"]`)를 사용한다.

```text
plinth/
├── package.json                       # npm workspaces 루트, 공용 스크립트(build/test/bake/check:copyright)
├── tsconfig.base.json                 # strict TypeScript 공용 설정
├── LICENSE                            # MIT License
├── THIRD_PARTY_LICENSES.md            # 외부 의존성·폰트 허용 목록(기본 0 외부 폰트)
├── README.md
├── PLAN.md                            # 본 설계서
├── .gitignore
├── scripts/
│   ├── bake.mjs                       # 크로스플랫폼 Blender 탐색(BLENDER_BIN → PATH → 기본 경로) + CLI 전달
│   ├── check-copyright.mjs            # 워킹 트리 + Git 이력 저작권 방화벽 스캔(런타임 디코딩 패턴, 오탐 0)
│   └── verify-stage-budget.mjs        # 스테이지별 전송량(< 2.5 MB) 및 스키마 무결성 검사
├── blender/
│   ├── bake_stage.py                  # 헤드리스 Cycles 자동 베이커 CLI 진입점
│   ├── core/
│   │   ├── __init__.py
│   │   ├── cycles.py                  # Blender 5.2 디바이스 캐스케이드(OPTIX→CUDA→HIP→METAL→CPU), OIDN, WebP Raw/AgX 저장
│   │   ├── concrete.py                # 절차적 콘크리트 갤러리 벽면(거푸집 이음매·P-콘 홀·미네랄 노이즈) & 바닥 슬래브
│   │   ├── lighting.py                # 3-소프트박스 AREA 조명 리그 + 정규화 프록시 광원 방향/가중치 추출
│   │   ├── camera.py                  # 정확한 column-major P@V 행렬 추출기 + < 1e-6 NDC 자체 검증
│   │   ├── atlas.py                   # numpy 3x2 / 3x1 / 2x2 타일 패커, repeat-clamp 거터 딜레이션, sqrt 인코딩, 포즈-0 RMSE 정합
│   │   ├── paper_solver.py            # @plinth/physics와 동일 수식의 Python/NumPy 포즈 생성기(6-포즈 매니폴드 정합)
│   │   └── validation.py              # 투영 오차·비신장성·NaN/Inf·포즈-0 RMSE·바이트 예산 자동 어서션
│   └── stages/
│       ├── __init__.py
│       ├── base.py                    # StageBuilder 추상 인터페이스 및 스테이지 레지스트리
│       ├── hanging_stand.py           # 시리즈 01: 01-hanging-stand 빌더
│       └── gallery_triptych.py        # 시리즈 02: 02-gallery-triptych 빌더
│                                      # (7단계 예정: softcover_zine.py, pinned_poster.py, ring_binder.py)
├── packages/
│   ├── physics/                       # @plinth/physics (0-dep TypeScript, Float64Array)
│   │   ├── package.json
│   │   ├── src/
│   │   │   ├── index.ts
│   │   │   ├── types.ts               # 경계조건 모드(clamped-pinned/clamped-free/spine-free/rigid-parallax) 및 파라미터 타입
│   │   │   ├── cholesky.ts            # 인플레이스 Cholesky 분해 및 전/후진 대입
│   │   │   ├── chain-solver.ts        # 비신장성 체인 + flexOffset + XPBD 비틀림/코너 + 쿨롱 마찰 + 백트래킹 + GSM + isSleeping
│   │   │   └── parallax-solver.ts     # rigid-parallax 2-DOF 임계감쇠 시점 응답 + isSleeping
│   │   └── test/
│   │       └── physics.test.ts        # Vitest: 길이 오차 < 1e-12 m, 바닥 관통 < 0.05 mm, 휴면 수렴, GSM 단조성, XPBD 안정성
│   └── stage-runtime/                 # @plinth/stage-runtime (0-dep TypeScript + WebGL2)
│       ├── package.json
│       ├── src/
│       │   ├── index.ts
│       │   ├── schema.ts              # StageManifest, RigModel 타입 및 런타임 검증기
│       │   ├── gl-utils.ts            # 셰이더 매크로 컴파일, VAO/텍스처/리소스 수명 관리
│       │   ├── shaders/
│       │   │   ├── folded-strip.ts    # GLSL ES 3.00: 포즈 공간 조도 + visibility() 잔차 + 해석적 AgX + paper spec
│       │   │   └── framed-gallery.ts  # GLSL ES 3.00: 리세스 액자 패럴랙스 + 라벳 조도 + 슐릭 프레넬 유리 반사
│       │   ├── artwork-slots.ts       # SlotAtlasManager: 앞/뒷면 분리, 비반전 뒷면 UV, cover/contain/paper-margin, ImageBitmap 캐시
│       │   ├── pose-weights.ts        # 순환 다중 구간 소프트맥스 가중치 + CPU 기준 포즈 전달 함수
│       │   ├── camera-rig.ts          # Wide/Hero/Detail 감쇠 전환 및 16:9 / 4:5 종횡비 프레이밍
│       │   ├── fallback-2d.ts         # prefers-reduced-motion / WebGL2 미지원 시 2D Canvas 아트워크 합성 폴백
│       │   ├── stage-controller.ts    # 플러그인 디스패처, isSleeping 0% CPU 루프, 컨텍스트 복구, 키보드, 4K 캡처/결정론적 스텝
│       │   ├── demo-artwork.ts        # CC0 절차 생성 테스트 시트(스위스 그리드 / 컬러 차트 / 기하학 포스터)
│       │   └── embed.ts               # 경량 선언형 [data-plinth-stage] 임베드 진입점
├── stages/
│   ├── registry.json                  # 전체 시리즈 목차(status: "ready" | "planned")
│   ├── 01-hanging-stand/
│   │   ├── stage.json
│   │   ├── rig/model.json
│   │   └── assets/{studio,room,unshadowed,receivers,baked,edges}.webp
│   ├── 02-gallery-triptych/
│   │   ├── stage.json
│   │   ├── rig/model.json
│   │   └── assets/{studio,room,irradiance,glaze-refl}.webp
│   ├── 03-softcover-zine/             # 7단계 확장 예약
│   └── 04-pinned-poster/              # 7단계 확장 예약
├── apps/
│   └── studio/                        # Vite 6 + TypeScript 경량 웹 목업 스튜디오(런타임 합산 <= 200 KB gzip 목표)
│       ├── index.html
│       ├── package.json
│       └── src/
│           ├── main.ts
│           ├── ui/                    # Stage Switcher, Slot Dropzones, Physics/Glare/Camera Controls, Export & Embed Modals
│           └── export/                # 4K PNG(16:9, 4:5) 캡처 및 결정론적 60fps WebM 레코더
└── tests/
    └── e2e/                           # Playwright 자동 검증 스위트
```

---

## 5. `stage.json` 매니페스트 스키마 및 `rig/model.json` 계약

### 5.1 TypeScript 스키마 정의 (`packages/stage-runtime/src/schema.ts`)

```ts
export type StageKind =
  | "folded-strip"
  | "framed-gallery"
  | "softcover-book"
  | "pinned-poster";

export type FitMode = "cover" | "contain" | "paper-margin";
export type CameraPresetId = "wide" | "hero" | "detail";

export interface AssetDescriptor {
  path: string;
  width: number;
  height: number;
  colorSpace: "srgb" | "linear-sqrt";
  grid?: [cols: number, rows: number];
  tileSize?: [width: number, height: number];
  gutterPx?: number;
}

export interface StageManifest {
  schemaVersion: "1.0.0";
  id: string;
  seriesIndex: number;
  title: string;
  subtitle: string;
  kind: StageKind;
  units: "meters";
  upAxis: "Z";
  handedness: "right";

  capabilities: {
    paperWeight: boolean;
    breeze: boolean;
    glassGlare: boolean;
    pointerDrag: boolean;
    pointerParallax: boolean;
    frontBackArtwork: boolean;
    batchUpload: boolean;
    stripSplit: boolean;
  };

  budget: {
    maxTransferBytes: number; // 기본 2_500_000
    measuredBytes: number;
    assetBreakdown: Record<string, number>;
  };

  assets: {
    rig: string;
    studioPlate: AssetDescriptor;
    roomPlate: AssetDescriptor;
    irradiance: AssetDescriptor;
    unshadowedPlate?: AssetDescriptor;
    receiverAtlas?: AssetDescriptor;
    edgeAtlas?: AssetDescriptor;
    glazeReflection?: AssetDescriptor;
  };

  camera: {
    baseAspect: number; // 16 / 9
    heroFovDeg: number;
    wideFovDeg: number;
    position: [number, number, number];
    target: [number, number, number];
    clipNear: number;
    clipFar: number;
    sensorFit: "HORIZONTAL" | "VERTICAL";
    defaultPreset: CameraPresetId;
    presets: Record<
      CameraPresetId,
      {
        label: string;
        zoom: number;
        pan: [number, number];
        plateSource: "room" | "studio" | "blend";
        aspectOverrides?: {
          "4:5"?: { zoom: number; pan: [number, number] };
        };
      }
    >;
    parallax?: {
      maxShiftX_m: number;
      maxShiftZ_m: number;
      maxYawDeg: number;
      maxPitchDeg: number;
      dampingRatio: number;
      naturalFreqHz: number;
    };
  };

  lighting: {
    mode: "pose-space" | "static-irradiance";
    irradianceScale: number; // 베이크 시 자동 산출 및 포즈-0 RMSE 정합
    viewTransform: "agx" | "reinhard-soft" | "linear";
    exposureEV: number;
    proxyLights: Array<{
      id: string;
      direction: [number, number, number];
      weight: number;
    }>;
    poseSpace?: {
      poseCount: number;
      railSampleQs: number[];
      foldCount: number;
      zones: Array<{
        rangeIndices: [number, number];
        blendRangeQ: [number, number];
      }>;
      softmax: { minVarianceM2: number; relativeScale: number };
      visibility: {
        normalBiasM: number;
        minDistanceM: number;
        selfExcludeMarginQ: number;
        ambientFloor: number;
      };
      residualSheet: {
        expGain: number;
        expMin: number;
        expMax: number;
        addGain: number;
        minShade: number;
      };
      residualReceiver: {
        expGain: number;
        expMin: number;
        expMax: number;
        addGain: number;
        maxOverFree: number;
      };
      irradianceUvPadding: {
        frontRect: [u0: number, v0: number, u1: number, v1: number];
        backRect: [u0: number, v0: number, u1: number, v1: number];
      };
    };
  };

  receiver?: {
    cleanRect: [u: number, v: number, w: number, h: number];
    activeRect: [u: number, v: number, w: number, h: number];
    bounds: [yMin: number, yMax: number, zMin: number, zMax: number];
    edgeAtlas?: {
      strataCount: number;
      nyquistStart: number;
      nyquistEnd: number;
      tilePx: [number, number];
      gutterPx: number;
    };
  };

  glazing?: {
    ior: number;
    defaultIntensity: number;
    minIntensity: number;
    maxIntensity: number;
    recessDepthM: number;
    frameDepthM: number;
    parallaxGain: number;
    tintLinear: [number, number, number];
    blurSpread: number;
  };

  paper: {
    defaultGsm: number;
    minGsm: number;
    maxGsm: number;
    thicknessAtDefaultGsmM: number;
    caliperExponent: number;
    albedoLinear: [number, number, number];
    backfaceAlbedoLinear: [number, number, number];
    rimAlbedoLinear: [number, number, number];
    specBase: number;
    specShadeScale: number;
    specFresnelStrength: number;
    specFresnelPower: number;
  };

  physics:
    | {
        solver: "inextensible-chain";
        boundaryMode: "clamped-pinned" | "clamped-free" | "spine-free";
        fixedSubstepS: number;
        gravityMps2: number;
        sheetWidthM: number;
        foldCount: number;
        foldPitchM: number;
        totalArcLengthM: number;
        thicknessOffsetBias: { front: number; back: number };
        nodesQ: number[];
        creaseQs: number[];
        clampEndQ: number;
        flexZone: {
          startQ: number;
          endQ: number;
          creaseRadiusM: number;
          panelRadiusM: number;
        };
        stiffness: {
          refGsm: number;
          exponent: number;
          rootNmPerRad: number;
          creaseNmPerRad: number;
          panelNmMPerRad: number;
          rootDamping: number;
          creaseDamping: number;
          panelDamping: number;
          linearAirDrag: number;
          maxAngularVelRadS: number;
        };
        torsionXpbd: {
          mode: "clamped-envelope" | "free-corner";
          inertia: number;
          stiffness: number;
          damping: number;
          compliance: number;
          fadeInRange: [q0: number, span: number];
          fadeOutRange: [q1: number, span: number];
          gripTorqueScale: number;
        };
        drag: {
          qRange: [number, number];
          springStiffness: number;
          springDamping: number;
          maxForceN: number;
          maxDeltaY: [number, number];
          maxDeltaZ: [number, number];
          pxToMeterClamp: [number, number];
          screenAxes: [[number, number], [number, number]];
        };
        breeze: {
          defaultEnabled: boolean;
          amplitudeN: number;
          frequenciesRadS: [number, number];
          weights: [number, number];
          phaseRad: number;
          attenuationLinkCount: number;
        };
        contact: {
          floorClearanceM: number;
          offBedFloorM: number;
          reliefBiasM: number;
          selfClearanceM: number;
          regionRangeQ: [number, number];
          selfPairsQ: Array<[number, number, number, number, 1 | -1]>;
          minPairDeltaQ: number;
          frictionMu: number;
          triggerGapM: number;
          maxPushM: number;
          pushSlopM: number;
          maxIterations: number;
          backtrackTriggerGapM: number;
          backtrackSteps: number;
          wallPlaneY: number | null;
        };
        sleep: {
          angularVelEps: number;
          twistVelEps: number;
          cornerVelEps: number;
          positionDriftEpsM: number;
          settleDurationS: number;
        };
      }
    | {
        solver: "rigid-parallax";
        dampingRatio: number;
        naturalFreqHz: number;
        sleepPosEps: number;
        sleepVelEps: number;
        settleDurationS: number;
      };

  slots: Array<{
    id: string;
    label: string;
    face: "front" | "back";
    aspectRatio: number;
    physicalSizeM: [widthM: number, heightM: number];
    atlas: {
      group: "front" | "back" | "dedicated";
      tileSizePx: [number, number];
      gutterPx: number;
      gridPos?: [col: number, row: number];
      gridShape?: [cols: number, rows: number];
    };
    uvMapping: {
      qRange?: [number, number];
      quadId?: string;
      flipU: boolean;
      flipV: boolean;
    };
    defaultFit: FitMode;
    defaultMargin: number;
    defaultDemoPreset: {
      kind: "swiss-grid" | "color-chart" | "geo-poster" | "blank-stock";
      variant: number;
      seed: number;
    };
  }>;

  demoSequence: {
    durationS: number;
    fps: 60;
    keyframes: Array<Record<string, number | string | boolean>>;
  };

  fallback2d: {
    mode: "strip-quads" | "homography-quads";
  };
}
```

### 5.2 `rig/model.json` 경량 지오메트리 계약
모든 실수 좌표는 소수점 5~6자리로 양자화해 직렬화한다.
- **공통 필드**: `schemaVersion: "1.0.0"`, `projection` (16 floats, column-major WebGL2 NDC), `roomProjection` (16 floats), `cameraPos` (`[x, y, z]`), `studioMeshes: Array<{ id: string; role: "room" | "fixture" | "frame"; positions: number[]; indices: number[] }>`.
- **`folded-strip` 전용 필드**:
  - `rows`: `[q, lx, ly, lz, cx, cy, cz, rx, ry, rz][]` (145행, 정수 접힘선 정렬)
  - `bed`: `[y, z][]` (스택 상면 프로파일)
  - `stockTop`: `number[3][]` (좌·중·우 종방향 크라운 높이 프로파일)
  - `poses`: `[lx, ly, lz, cx, cy, cz, rx, ry, rz][][]` (6개 베이크 포즈, `rows`와 1:1 정렬)
- **`framed-gallery` 전용 필드**:
  - `frames`: `Array<{ slotId: string; printQuad: [Vec3, Vec3, Vec3, Vec3]; printUv: [Vec2, Vec2, Vec2, Vec2]; glazeQuad: [Vec3, Vec3, Vec3, Vec3]; normal: Vec3; rabbetMesh: { positions: number[]; indices: number[] } }>`

### 5.3 스테이지별 `stage.json` 핵심 예시 (클린룸 고유 치수)

#### 시리즈 01: `stages/01-hanging-stand/stage.json` (요약 예시)
```json
{
  "schemaVersion": "1.0.0",
  "id": "01-hanging-stand",
  "seriesIndex": 1,
  "title": "Hanging Stand",
  "subtitle": "Concrete gallery corner with matte black steel stand & 6-panel accordion sheet",
  "kind": "folded-strip",
  "units": "meters",
  "upAxis": "Z",
  "handedness": "right",
  "capabilities": {
    "paperWeight": true,
    "breeze": true,
    "glassGlare": false,
    "pointerDrag": true,
    "pointerParallax": false,
    "frontBackArtwork": true,
    "batchUpload": true,
    "stripSplit": true
  },
  "budget": { "maxTransferBytes": 2500000, "measuredBytes": 0, "assetBreakdown": {} },
  "assets": {
    "rig": "rig/model.json",
    "studioPlate": { "path": "assets/studio.webp", "width": 1920, "height": 1080, "colorSpace": "srgb" },
    "roomPlate": { "path": "assets/room.webp", "width": 1920, "height": 1080, "colorSpace": "srgb" },
    "unshadowedPlate": { "path": "assets/unshadowed.webp", "width": 512, "height": 256, "colorSpace": "srgb" },
    "receiverAtlas": {
      "path": "assets/receivers.webp",
      "width": 1128, "height": 320, "colorSpace": "srgb",
      "grid": [3, 2], "tileSize": [360, 144], "gutterPx": 8
    },
    "irradiance": {
      "path": "assets/baked.webp",
      "width": 768, "height": 1536, "colorSpace": "linear-sqrt",
      "grid": [3, 2], "tileSize": [256, 768], "gutterPx": 4
    },
    "edgeAtlas": {
      "path": "assets/edges.webp",
      "width": 1056, "height": 480, "colorSpace": "srgb",
      "grid": [2, 2], "tileSize": [512, 224], "gutterPx": 8
    }
  },
  "lighting": {
    "mode": "pose-space",
    "irradianceScale": 1.85,
    "viewTransform": "agx",
    "exposureEV": 0.0,
    "proxyLights": [
      { "id": "key-left", "direction": [-0.52, -0.35, 0.78], "weight": 0.62 },
      { "id": "fill-right", "direction": [0.44, -0.52, 0.73], "weight": 0.30 },
      { "id": "kicker-top", "direction": [0.08, 0.30, 0.95], "weight": 0.24 }
    ],
    "poseSpace": {
      "poseCount": 6,
      "foldCount": 6,
      "railSampleQs": [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6],
      "zones": [
        { "rangeIndices": [0, 5], "blendRangeQ": [0.5, 2.4] },
        { "rangeIndices": [2, 7], "blendRangeQ": [2.0, 3.8] },
        { "rangeIndices": [5, 10], "blendRangeQ": [3.6, 4.8] },
        { "rangeIndices": [7, 12], "blendRangeQ": [4.0, 5.2] }
      ],
      "softmax": { "minVarianceM2": 2.5e-8, "relativeScale": 0.10 },
      "visibility": { "normalBiasM": 3.5e-5, "minDistanceM": 4.5e-5, "selfExcludeMarginQ": 0.018, "ambientFloor": 0.035 },
      "residualSheet": { "expGain": 1.45, "expMin": -0.55, "expMax": 0.65, "addGain": 0.032, "minShade": 0.002 },
      "residualReceiver": { "expGain": 1.20, "expMin": -0.50, "expMax": 0.60, "addGain": 0.055, "maxOverFree": 1.05 },
      "irradianceUvPadding": {
        "frontRect": [0.0156, 0.0104, 0.4844, 0.9896],
        "backRect": [0.5156, 0.0104, 0.9844, 0.9896]
      }
    }
  },
  "physics": {
    "solver": "inextensible-chain",
    "boundaryMode": "clamped-pinned",
    "fixedSubstepS": 0.0083333333,
    "gravityMps2": 9.81,
    "sheetWidthM": 0.104,
    "foldCount": 6,
    "foldPitchM": 0.082,
    "totalArcLengthM": 0.492,
    "thicknessOffsetBias": { "front": 0.25, "back": -0.75 },
    "nodesQ": [0.14, 0.55, 1, 1.48, 2, 2.48, 3, 3.4, 3.74, 4, 4.25, 4.56, 4.84, 5, 5.24, 5.5, 5.76, 6],
    "creaseQs": [1, 2, 3, 4, 5],
    "clampEndQ": 0.14,
    "flexZone": { "startQ": 0.14, "endQ": 3.85, "creaseRadiusM": 0.0011, "panelRadiusM": 0.012 },
    "breeze": { "defaultEnabled": false, "amplitudeN": 0.0011, "frequenciesRadS": [1.83, 3.13], "weights": [0.65, 0.35], "phaseRad": 0.7, "attenuationLinkCount": 10 },
    "sleep": { "angularVelEps": 0.0001, "twistVelEps": 0.0001, "cornerVelEps": 0.00001, "positionDriftEpsM": 0.000002, "settleDurationS": 0.35 }
  },
  "slots": [
    {
      "id": "front-1", "label": "Front Panel 1", "face": "front",
      "aspectRatio": 1.2683, "physicalSizeM": [0.104, 0.082],
      "atlas": { "group": "front", "tileSizePx": [1024, 808], "gutterPx": 16, "gridPos": [0, 0], "gridShape": [2, 3] },
      "uvMapping": { "qRange": [0, 1], "flipU": false, "flipV": false },
      "defaultFit": "cover", "defaultMargin": 0.0,
      "defaultDemoPreset": { "kind": "swiss-grid", "variant": 1, "seed": 101 }
    },
    {
      "id": "back-1", "label": "Back Panel 1", "face": "back",
      "aspectRatio": 1.2683, "physicalSizeM": [0.104, 0.082],
      "atlas": { "group": "back", "tileSizePx": [1024, 808], "gutterPx": 16, "gridPos": [0, 0], "gridShape": [2, 3] },
      "uvMapping": { "qRange": [0, 1], "flipU": true, "flipV": false },
      "defaultFit": "cover", "defaultMargin": 0.0,
      "defaultDemoPreset": { "kind": "blank-stock", "variant": 0, "seed": 201 }
    }
  ],
  "fallback2d": { "mode": "strip-quads" }
}
```
*(실제 `01-hanging-stand/stage.json`에는 `front-1..front-6` 및 `back-1..back-6` 12개 슬롯과 `camera`, `receiver`, `paper`, `stiffness`, `torsionXpbd`, `drag`, `contact`, `demoSequence` 전 필드가 채워진다.)*

#### 시리즈 02: `stages/02-gallery-triptych/stage.json` (요약 예시)
```json
{
  "schemaVersion": "1.0.0",
  "id": "02-gallery-triptych",
  "seriesIndex": 2,
  "title": "Gallery Triptych",
  "subtitle": "Cast-in-place concrete wall with three matte black glazed frames",
  "kind": "framed-gallery",
  "units": "meters",
  "upAxis": "Z",
  "handedness": "right",
  "capabilities": {
    "paperWeight": false,
    "breeze": false,
    "glassGlare": true,
    "pointerDrag": false,
    "pointerParallax": true,
    "frontBackArtwork": false,
    "batchUpload": true,
    "stripSplit": false
  },
  "assets": {
    "rig": "rig/model.json",
    "studioPlate": { "path": "assets/studio.webp", "width": 1920, "height": 1080, "colorSpace": "srgb" },
    "roomPlate": { "path": "assets/room.webp", "width": 1920, "height": 1080, "colorSpace": "srgb" },
    "irradiance": {
      "path": "assets/irradiance.webp",
      "width": 816, "height": 376, "colorSpace": "linear-sqrt",
      "grid": [3, 1], "tileSize": [256, 360], "gutterPx": 8
    },
    "glazeReflection": { "path": "assets/glaze-refl.webp", "width": 1024, "height": 512, "colorSpace": "srgb" }
  },
  "lighting": {
    "mode": "static-irradiance",
    "irradianceScale": 1.65,
    "viewTransform": "agx",
    "exposureEV": 0.0,
    "proxyLights": [
      { "id": "gallery-wash-left", "direction": [-0.35, -0.78, 0.52], "weight": 0.52 },
      { "id": "gallery-wash-right", "direction": [0.35, -0.78, 0.52], "weight": 0.48 }
    ]
  },
  "glazing": {
    "ior": 1.52,
    "defaultIntensity": 0.38,
    "minIntensity": 0.0,
    "maxIntensity": 0.85,
    "recessDepthM": 0.016,
    "frameDepthM": 0.028,
    "parallaxGain": 0.45,
    "tintLinear": [0.97, 0.99, 0.985],
    "blurSpread": 0.0
  },
  "physics": {
    "solver": "rigid-parallax",
    "dampingRatio": 0.92,
    "naturalFreqHz": 4.2,
    "sleepPosEps": 0.00005,
    "sleepVelEps": 0.0002,
    "settleDurationS": 0.25
  },
  "slots": [
    {
      "id": "frame-left", "label": "Left Frame", "face": "front",
      "aspectRatio": 0.6746, "physicalSizeM": [0.456, 0.676],
      "atlas": { "group": "dedicated", "tileSizePx": [1536, 2160], "gutterPx": 0 },
      "uvMapping": { "quadId": "frame-left", "flipU": false, "flipV": false },
      "defaultFit": "paper-margin", "defaultMargin": 0.08,
      "defaultDemoPreset": { "kind": "geo-poster", "variant": 1, "seed": 301 }
    },
    {
      "id": "frame-center", "label": "Center Frame", "face": "front",
      "aspectRatio": 0.6746, "physicalSizeM": [0.456, 0.676],
      "atlas": { "group": "dedicated", "tileSizePx": [1536, 2160], "gutterPx": 0 },
      "uvMapping": { "quadId": "frame-center", "flipU": false, "flipV": false },
      "defaultFit": "paper-margin", "defaultMargin": 0.08,
      "defaultDemoPreset": { "kind": "color-chart", "variant": 2, "seed": 302 }
    },
    {
      "id": "frame-right", "label": "Right Frame", "face": "front",
      "aspectRatio": 0.6746, "physicalSizeM": [0.456, 0.676],
      "atlas": { "group": "dedicated", "tileSizePx": [1536, 2160], "gutterPx": 0 },
      "uvMapping": { "quadId": "frame-right", "flipU": false, "flipV": false },
      "defaultFit": "paper-margin", "defaultMargin": 0.08,
      "defaultDemoPreset": { "kind": "swiss-grid", "variant": 3, "seed": 303 }
    }
  ],
  "fallback2d": { "mode": "homography-quads" }
}
```

> **설계 근거 (`02-gallery-triptych` 조명 모드)**: 액자 내부 작품은 강체 고정이므로 동일한 빈 포즈 6장을 중복 저장하는 대신 `static-irradiance`(3×1 내측 라벳 그림자 비네트, ~15–30 KB)와 시점 이동에 따라 실시간 슬라이딩하는 `glaze-refl.webp` 유리 반사(~20–45 KB)를 조합한다. 이로써 스테이지 전송량을 ~0.7 MB 이하로 낮추면서도 연속적이고 날카로운 유리 반사를 구현한다. 추후 트랙 조명 스위프가 필요할 경우 `bake_stage.py --pose-sweep` 확장으로 3×2 포즈 모드를 선택할 수 있다.

---

## 6. `blender/bake_stage.py` 상세 설계 (Blender 5.2 LTS + Cycles)

### 6.1 CLI 인터페이스 및 품질 프리셋
```powershell
# 직접 호출 (공통 검증 게이트 #1)
blender --background --python blender/bake_stage.py -- --stage 01-hanging-stand --quality standard --device auto

# 크로스플랫폼 npm 래퍼 (Windows Blender 5.2 자동 탐색 포함)
npm run bake -- 01-hanging-stand --quality standard
npm run bake -- 02-gallery-triptych --quality standard
```
- CLI 인자: `--stage <id>` (필수), `--quality draft|standard|production` (기본 `standard`), `--device auto|optix|cuda|cpu` (기본 `auto`), `--out <dir>` (기본 `stages/<id>`), `--seed 42`, `--allow-oversize` (예산 초과 시 경고만 출력).

| 프리셋 | 뷰티/수신자 플레이트 SPP | 선형 조도 베이크 SPP | 플레이트 해상도 | 용도 |
| --- | --- | --- | --- | --- |
| `draft` | `32` | `16` | `1920×1080` (OIDN GPU) | RTX 3070 15초 내 빠른 반복·CI 스모크 |
| `standard` | `128` | `64` | `1920×1080` (OIDN GPU) | 기본 릴리스 후보 |
| `production` | `256` | `128` | `1920×1080` (OIDN GPU) | 최종 배포 아틀라스 |

### 6.2 자동 베이커 파이프라인 흐름

```mermaid
flowchart TD
    CLI["blender/bake_stage.py CLI"] --> CFG["core/cycles.py (OPTIX/CUDA/CPU + OIDN + Seed)"]
    CFG --> ROUTE{"Stage Registry"}
    ROUTE -->|"01-hanging-stand"| S1A["concrete.py + lighting.py (Gallery Corner + 3 Softboxes)"]
    S1A --> S1B["Stand + Crowned Stack + Crease-Aligned Sheet (145x7)"]
    S1B --> S1C["paper_solver.py (6-Pose Hysteresis Loop)"]
    S1C --> S1D["Render Plates (studio, room, unshadowed, 6-pose receivers)"]
    S1D --> S1E["Bake 6-Pose Linear DIFFUSE Irradiance + Pose-0 RMSE Fit"]
    S1E --> S1F["atlas.py Pack (baked 3x2, receivers 3x2, edges 2x2)"]

    ROUTE -->|"02-gallery-triptych"| S2A["concrete.py + lighting.py (Concrete Wall + Clerestory Card)"]
    S2A --> S2B["3 Matte Black Frames + Rabbets + Print & Glaze Quads"]
    S2B --> S2C["Render Plates (studio Hero 50mm, room Wide 34mm)"]
    S2C --> S2D["Bake 3x1 Rabbet Irradiance + Planar Glaze Reflection"]
    S2D --> S2E["atlas.py Pack (irradiance 3x1, glaze-refl) + Scale Fit"]

    S1F --> CAM["camera.py (Column-Major P@V + NDC Self-Check)"]
    S2E --> CAM
    CAM --> EXPORT["Write rig/model.json & stage.json"]
    EXPORT --> VAL["validation.py (Length, NaN, NDC, RMSE, Budget < 2.5 MB)"]
```

### 6.3 시리즈 01 (`01-hanging-stand`) 9단계 베이크 절차
1. **씬 초기화 및 Cycles 설정 (`core/cycles.py`)**: 단위 `METRIC`, 시드 고정, `OPTIX → CUDA → HIP → METAL → CPU` 순 디바이스 탐색, GPU OIDN(`RGB_ALBEDO_NORMAL`), 노드 트리 생성 시 `if block.node_tree is None: block.use_nodes = True` 가드 적용.
2. **콘크리트 갤러리 코너 및 조명 (`core/concrete.py`, `core/lighting.py`)**: 뒷벽(`y = +0.58 m`, `4.6 × 2.6 m`, 거푸집 패널 모듈·P-콘 타이로드 홀·다중 스케일 미네랄 노이즈), 바닥 슬래브(`z = 0.0 m`, `4.2 × 3.4 m`, 익스팬션 조인트), 카메라 밖 좌·우·천장 바운스 월(간접광 밀폐) + 3개 `AREA` 소프트박스(좌측 상단 키, 우측 전면 필, 상단 후면 키커) 구축 및 정규화 방향·가중치 추출.
3. **매트 블랙 스틸 스탠드 및 접지 스택 (`stages/hanging_stand.py`)**: 파우더코팅 매트 블랙(`base_color ≈ 0.032` linear, `roughness ≈ 0.44`, `metallic ≈ 0.85`) 계단형 베이스 플린스(`0.176 × 0.132 × 0.024 m`, 하단 `4 mm` 그림자 턱), 우측 후방 각파이프(`10 × 10 mm`, `z = 0.372 m`), 상단 캔틸레버 팔, 평판 핀치 클램프(`108 × 14 × 5 mm`) + 베이스 위 접지 스택(`0.104 × 0.082 × 0.028 m`, `0.3 mm` 자연 크라운 곡률을 `bed`/`stockTop`으로 샘플링).
4. **접힘선 정렬 시트 메시 생성**: `W = 0.104 m`, `P = 0.082 m`, 6단(총 호길이 `0.492 m`), 패널당 24개 비균등 행(정수 접힘선 $q \in \{0..6\}$에 코사인/거듭제곱 밀집 → 총 145행 × 7열), 앞면(`frontRect` 좌측 절반)·뒷면(`backRect` 우측 절반) 분리 베이크 UV 배치.
5. **6-포즈 히스테리시스 루프 생성 (`core/paper_solver.py`)**: `@plinth/physics`와 동일 수식의 Python/NumPy 솔버로 `[0: rest, 1: pull_low, 2: pull_mid, 3: pull_peak, 4: return_mid, 5: push_in]` 6개 물리 정합 포즈 생성.
6. **뷰티·클린·수신자 플레이트 렌더링 (`AgX`, `look = 'None'`, `exposure = 0.0`, 네이티브 `WEBP`)**:
   - `studio.webp`: Hero 카메라(`pos = (0.38, -0.96, 0.42)`, `target = (0.00, 0.02, 0.19)`, `52 mm` / `36 mm` 센서, `1920×1080`), 동적 시트를 숨긴 스탠드·룸·클린 스택 기준(고스트 그림자 원천 제거).
   - `room.webp`: 동일 광학 중심 `30 mm` Wide 카메라(와이드 전환 시 디스오클루전 없음).
   - `unshadowed.webp`: 시트 숨김 상태에서 스택 상면 `cleanRect` 영역 크롭.
   - `receivers.webp`: 6포즈 각각에서 시트를 그림자 전용(`visible_camera = False`, `visible_shadow = True`)으로 설정해 `activeRect` 크롭 → `numpy`로 3×2 타일 + `8 px` repeat-clamp 거터 패킹.
7. **6-포즈 선형 조도 아틀라스 베이크 (`baked.webp`)**: 시트 머티리얼을 순백 Diffuse(`albedo = (1.0, 1.0, 1.0)`)로 고정해 Cycles `DIFFUSE` 패스(`use_pass_direct = True`, `use_pass_indirect = True`, `use_pass_color = False`)를 `float_buffer = True` 선형 이미지로 포즈당 1장 베이크. `irradianceScale`을 자동 산출하고 포즈-0 순백 뷰티 렌더와 최소자승 노출/톤매핑 정합(RMSE 로깅) 후 $\text{enc} = \text{clip}(\sqrt{E / \text{irradianceScale}}, 0, 1)$ 인코딩 + 3×2 패킹·거터 딜레이션 → 임시 Export 씬(`view_transform = 'Raw'`, `color_management = 'OVERRIDE'`, `file_format = 'WEBP'`, `quality = 85`) 저장.
8. **스택 측면 안티에일리어싱 아틀라스 생성 (`edges.webp`)**: `2×2` 타일(정면/측면 × 고해상도 종이 지층 디테일/수직 저역통과 프리필터, `8 px` 거터).
9. **`rig/model.json` & `stage.json` 출력 + 5개 자동 검증 어서션 (`core/validation.py`)**: 카메라 투영 오차 `< 1e-6` NDC, 6포즈 링크 길이 오차 `< 1e-12 m`, `NaN`/`Inf` 0픽셀, 포즈-0 시트-플레이트 정합 RMSE 기록, 총 스테이지 바이트 크기 `<= 2,500,000 B`.

### 6.4 시리즈 02 (`02-gallery-triptych`) 7단계 베이크 절차
1. 씬 초기화 및 Cycles 설정(`01`과 동일 코어 재사용).
2. 정면 입면 콘크리트 갤러리 벽면(`y = 0.0 m`, `4.8 × 2.8 m`, 4단 수평 거푸집 이음매 + 대칭 P-콘 홀 + 미네랄 패티나) + 3-소프트박스 갤러리 조명 + 카메라 뒤쪽 고창(clerestory) 소프트 반사 카드(`visible_camera = False`, `visible_glossy = True`).
3. 매트 블랙 아노다이징 알루미늄 액자 3개(`frame-left`, `frame-center`, `frame-right`, 외곽 `0.48 × 0.70 m`, 베젤 `12 mm`, 깊이 `28 mm`, 액자 간격 `34 mm`, 중심 `z = 1.45 m`) + 내부 리세스 스페이서 라벳 + 순백 인화지 백킹 쿼드(`y = -0.005 m`, `albedo = 1.0`) + 리세스 유리 쿼드(`y = -0.021 m`, `IOR = 1.52`).
4. 뷰티 플레이트 렌더링(`AgX`, 유리/인화지 분리): `studio.webp` (Hero 정면 `pos = (0.0, -2.55, 1.45)`, `50 mm`) 및 `room.webp` (Wide `34 mm`, `Wide` 프리셋 및 `±0.18 m` 시점 패럴랙스용 오버스캔).
5. `irradiance.webp` (3×1 선형 제곱근 압축 `DIFFUSE` direct+indirect 베이크 — 각 액자 내측 4면 라벳 비네트 그림자 및 좌→우 광량 감쇠) + `glaze-refl.webp` (`1024×512` 갤러리 창·복도 반사 패스, 런타임에서 시선 벡터 $\mathbf{V}$에 따라 슐릭 프레넬 $F = F_0 + (1 - F_0)(1 - \mathbf{N}\cdot\mathbf{V})^5$로 연속 슬라이딩).
6. `irradianceScale` 자동 노출/톤매핑 정합.
7. `rig/model.json` & `stage.json` 직렬화 + 자동 검증 어서션 실행.

### 6.5 색공간 및 톤매핑 정합 규약
- **뷰티·클린·수신자·유리 반사 플레이트**: Blender `AgX` → sRGB `WEBP` → WebGL2 `SRGB8_ALPHA8` 업로드.
- **조도 아틀라스 (`baked.webp`, `irradiance.webp`)**: Blender 선형 `DIFFUSE` → $\sqrt{E / \text{irradianceScale}}$ → `Raw` `WEBP` → WebGL2 `RGBA8` 업로드 → 셰이더에서 $e^2 \cdot \text{irradianceScale}$ 복원.
- **사용자 아트워크 (`ink`)**: sRGB PNG/JPG/WebP → `SRGB8_ALPHA8` 업로드(하드웨어 선형화) → `reflected = base_lin * shade_lin + subtlePaperSpec_lin` → 오픈소스 해석적 AgX 톤매퍼(Troy Sobotka AgX inset/outset 행렬 + 6차 다항 시그모이드, MIT) → `srgb()` 출력. 포스터 원색 보존을 위해 `paper.albedoLinear`와 `tonemapMode`를 `stage.json`에서 조정 가능하게 둔다.

### 6.6 스테이지별 전송 용량 예산표 (`< 2.5 MB` 하드 게이트)

| 스테이지 | 에셋 항목 | 해상도 / 형식 | 예상 용량 | 보수적 상한 |
| --- | --- | --- | --- | --- |
| `01-hanging-stand` | `studio.webp` | `1920×1080` WebP (q=84) | 140–220 KB | 450 KB |
| | `room.webp` | `1920×1080` WebP (q=78) | 110–180 KB | 400 KB |
| | `unshadowed.webp` | `512×256` WebP (q=86) | 15–25 KB | 40 KB |
| | `receivers.webp` | `1128×320` (3×2) WebP (q=82) | 35–60 KB | 90 KB |
| | `baked.webp` | `768×1536` (3×2) Raw WebP (q=85) | 50–100 KB | 140 KB |
| | `edges.webp` | `1056×480` (2×2) WebP (q=82) | 35–65 KB | 95 KB |
| | `rig/model.json` + `stage.json` | 5~6자리 양자화 JSON | ~93 KB raw (~23 KB gzip) | 120 KB |
| | **시리즈 01 합계** | | **~0.48–0.74 MB** | **~1.34 MB (< 2.5 MB)** |
| `02-gallery-triptych` | `studio.webp` | `1920×1080` WebP (q=86) | 180–350 KB | 520 KB |
| | `room.webp` | `1920×1080` WebP (q=80) | 140–280 KB | 450 KB |
| | `irradiance.webp` | `816×376` (3×1) Raw WebP (q=88) | 15–30 KB | 50 KB |
| | `glaze-refl.webp` | `1024×512` WebP (q=84) | 20–45 KB | 80 KB |
| | `rig/model.json` + `stage.json` | JSON | ~20 KB raw | 35 KB |
| | **시리즈 02 합계** | | **~0.38–0.73 MB** | **~1.14 MB (< 2.5 MB)** |
| 공용 | 기본 CC0 데모 아트워크 | 클라이언트 Canvas 절차 생성 | **0 B** | **0 B** |
| 공용 | 런타임 + 스튜디오 번들 | JS + CSS (gzip) | **~80–150 KB** | **200 KB** |

---

## 7. 아트워크 교체 API, 스튜디오 UI 및 X 공유 익스포트 (`apps/studio`)

### 7.1 공용 런타임 API (`@plinth/stage-runtime`)
```ts
const stage = await createStage(container, "/stages/01-hanging-stand/stage.json", {
  onStats: (stats) => { /* isSleeping, rafActive, drawCalls, transferBytes */ },
});
await stage.setArtwork("front-1", imageSource, { fit: "cover" });
await stage.setBatchArtwork([
  { slotId: "front-1", source: img1, fit: "paper-margin", margin: 0.08 },
  { slotId: "back-1", source: img2, fit: "contain" },
]);
await stage.applyStripArtwork("front", tallPosterImage, { fit: "cover" });
stage.clearArtwork("front-1"); // 절차적 CC0 테스트 시트로 복원
stage.setPaperWeight(220);       // 60..300 gsm (Series 01)
stage.setBreeze(true);           // 미세 기류 온/오프 (Series 01)
stage.setGlassGlare(0.55);       // 유리 반사 강도 0..1 (Series 02)
stage.setCameraPreset("detail", "4:5");
const pngBlob = await stage.captureStill({ width: 3840, height: 2160, aspect: "16:9", mimeType: "image/png" });
const webmBlob = await stage.recordDemo({ fps: 60, bitrateMbps: 16 });
stage.dispose();
```

### 7.2 종횡비 보정(`fit`) 및 뒷면 비반전 UV 규칙
- 슬롯 타일 $(W_s, H_s)$와 원본 이미지 $(W_i, H_i)$에 대해:
  - `cover`: $s = \max(W_s / W_i, H_s / H_i)$로 중앙 크롭, 왜곡 0.
  - `contain`: $s = \min(W_s / W_i, H_s / H_i)$로 중앙 배치, 여백은 `paper.albedoLinear` 중립 지면색 채움.
  - `paper-margin`: 사방 여백 비율 $m \in [0, 0.25]$ (액자 기본 `0.08`)만큼 내접 영역 $(W_s (1 - 2m), H_s (1 - 2m))$을 만든 뒤 그 안에 `contain` 배치.
- **뒷면 비반전 UV 증명**: 오른손 좌표계 앞면 외향 법선 $\mathbf{n} = \text{normalize}(\partial \mathbf{p}/\partial u \times \partial \mathbf{p}/\partial v)$의 가로 읽기 접선이 $+\partial \mathbf{p}/\partial u$라면, 반대편 법선 $-\mathbf{n}$에서 정방향으로 읽히는 가로 접선은 $-\partial \mathbf{p}/\partial u$이다. 따라서 `face === "back"` 슬롯은 항상 `flipU: true`($u_{\text{back}} = 1 - u$)로 샘플링해 텍스트·도판이 거울처럼 반전되지 않는다.
- 원본 `ImageBitmap`을 슬롯별로 메모리에 유지하므로, `cover`/`contain`/`paper-margin` 전환 시 재업로드나 세대 열화 없이 즉시 재래스터화하며, 4K 스틸 출력 시 `MAX_RENDERBUFFER_SIZE` 범위 내에서 최고 해상도로 샘플링한다.

### 7.3 스튜디오 UI 및 X 바이럴 익스포트 기능
- **Stage Switcher**: 상단 바에서 `01 Hanging Stand` · `02 Gallery Triptych` 즉시 전환(로드맵 배지로 `03 Softcover Zine`, `04 Pinned Poster` 표시).
- **Drop-to-Mockup**: `stage.capabilities`에 따라 슬롯 드롭존 자동 구성(시리즈 01: Front `1–6`, 접이식 Back `1–6`, 일괄 업로드, 단일 세로 스트립 자동 분할; 시리즈 02: `Left`/`Center`/`Right` + 일괄 업로드).
- **물리·재질·카메라 컨트롤**:
  - 시리즈 01: 평량 슬라이더(`60–300 gsm`), 지면 틴트(Neutral White / Warm Cotton / Cool Uncoated), 미세 기류(Breeze) 토글, 포즈 리셋.
  - 시리즈 02: 유리 반사 강도(`0–100%`), 매트 여백 슬라이더, 시점 패럴랙스 리셋.
  - 공통: 카메라 프레이밍(`Wide` / `Hero` / `Detail`), CC0 테스트 시트 프리셋 전환(`Swiss Grid` / `Color Chart` / `Geometric Poster`).
- **1-Click Export for X**:
  - `Export 4K Still (PNG)`: `16:9` (`3840×2160`) 및 X 피드 최적화 `4:5` (`2160×2700`) 선택. HTML HUD 없이 오프스크린 리사이즈 후 단일 렌더 → `canvas.toBlob('image/png')` 다운로드 → 원래 뷰포트·휴면 상태 복원.
  - `Record 60fps Demo (WebM)`: `stage.demoSequence` (5.5초, 고정 `dt = 1/60 s`, 프레임당 물리 `2 × 1/120 s` 서브스텝)를 결정론적으로 재생(시리즈 01: 부드러운 집기·들림·그림자 스윕·자연 복원; 시리즈 02: 매끄러운 갤러리 수평 시점 이동 및 유리 반사 글린트). `canvas.captureStream(0)` + `track.requestFrame()` 페이싱 + `MediaRecorder`(`video/webm;codecs=vp9` → `vp8` 폴백, 14–18 Mbps)로 저사양 기기에서도 프레임 드롭·타이밍 흔들림 방지.
  - `Embed Snippet`: 현재 스테이지 ID·프레이밍·GSM/글레어 설정을 반영한 `<div data-plinth-stage="..."></div><script type="module" src="..."></script>` 스니펫 원클릭 복사.

---

## 8. 저작권 방화벽 정책 및 스캔 절차

1. **절대 금지 자산**: 참고 사이트·드라이브의 브랜드 로고, 원본 표지·인쇄 지면 이미지, 유료/미확인 외부 폰트, 원본 `.ai`/`.blend`/`.glb`/`.json` 정점 데이터는 단 1바이트도 본 저장소와 Git 이력에 포함하지 않는다.
2. **참고 파일 격리**: 참고 문서는 저장소 외부 임시 경로에만 보관하고, 최초 `git init` 및 커밋 전부터 `scripts/check-copyright.mjs`를 필수 통과시킨다.
3. **자동 방화벽 스캐너 (`scripts/check-copyright.mjs`)**:
   - **금지 식별자 검사**: 스크립트 파일 자체에 금지 문자열이 평문으로 남지 않도록 문자 코드/인코딩 배열을 런타임 디코딩해 저장소 전체 텍스트 파일을 대소문자 무시 스캔(0건 필수).
   - **금지 파일명 패턴 검사**: `cover-*.webp`, `print-[1-6].webp`, `01.webp`, `*.ai` 등 차단.
   - **폰트 화이트리스트 검사**: `*.woff`, `*.woff2`, `*.ttf`, `*.otf` 파일이 존재하면 `THIRD_PARTY_LICENSES.md` 등록 여부 검증(기본 구성은 시스템 산세리프 + SVG/Canvas 기하 벡터만 사용해 0개 유지).
   - **Git 이력 스캔**: `git log --all --stat` 및 커밋 diff에서 금지 패턴 0건 확인.
4. **기본 데모 아트워크**: `packages/stage-runtime/src/demo-artwork.ts`에서 순수 코드로 생성하는 CC0 그래픽 테스트 시트(스위스 타이포 그리드, 컬러 차트, 기하학 포스터)만 사용한다.

---

## 9. 단계별 실행 로드맵 및 공통 자동 검증 게이트

### 9.1 단계별 로드맵
| 단계 | 목표 | 핵심 산출물 |
| --- | --- | --- |
| **1단계 (현재)** | 아키텍처·스키마·베이커 설계 확정 및 검토 | `PLAN.md` |
| **2단계** | 모노레포 스캐폴드 + 스키마 + 자동화 스크립트 | `package.json` (npm workspaces), `tsconfig.base.json`, `LICENSE`, `scripts/{bake,check-copyright,verify-stage-budget}.mjs`, `packages/stage-runtime/src/schema.ts` |
| **3단계** | 비신장성 종이 물리 코어 구현 및 단위 검증 | `packages/physics` + Vitest 물리 게이트 통과 |
| **4단계** | Blender 5.2 Cycles 베이커 구현 및 시리즈 1·2 베이크 | `blender/core/*`, `blender/stages/{hanging_stand,gallery_triptych}.py`, `blender/bake_stage.py`, `stages/01-hanging-stand`, `stages/02-gallery-triptych` (렌더 결과 육안 검수 포함) |
| **5단계** | WebGL2 런타임 + 스튜디오 앱 + 익스포트 구현 | `packages/stage-runtime`, `apps/studio` (Stage Switcher, Drop-to-Mockup, 4K PNG, 60fps WebM, Embed Snippet, 2D 폴백, 키보드) |
| **6단계** | 전체 자동 검증 게이트 통과 및 릴리스 준비 | Playwright E2E(아트워크 교체 전/후, 유휴 `rAF === 0`, `< 2.5 MB`, 뒷면 비반전, reduced-motion, 익스포트) + 저작권 스캔 0건 |
| **7단계 (확장)** | 후속 시리즈 추가 | `03-softcover-zine`, `04-pinned-poster`, 별개 클린룸 계보 `05-ring-binder` |

### 9.2 모든 스테이지 공통 완료 게이트 (자동 실행 명령)
1. **Cycles 자동 베이크 게이트**:
   ```powershell
   # Blender PATH 등록 시 직접 실행 (또는 npm run bake -- <stage-id>)
   blender --background --python blender/bake_stage.py -- --stage 01-hanging-stand
   blender --background --python blender/bake_stage.py -- --stage 02-gallery-triptych
   ```
   - 기준: 종료 코드 `0`, 에러 `0건`, 플레이트 + 조도/그림자 아틀라스 + `rig/model.json` + `stage.json` 자동 생성, 자체 검증 어서션(NDC `< 1e-6`, 길이 오차 `< 1e-12 m`, `NaN` 0건, 총 용량 `< 2.5 MB`) 통과.
2. **물리 단위 테스트 게이트**:
   ```powershell
   npm test --workspace=@plinth/physics
   ```
   - 기준: 모든 링크 길이 오차 `< 1e-12 m`, 바닥·자기접촉 관통 `< 0.05 mm` (`5e-5 m`), 릴리스 후 `isSleeping === true` 수렴, GSM 60–300 단조 강성 및 XPBD 타임스텝 안정성 통과.
3. **Playwright E2E 및 성능 게이트**:
   ```powershell
   npm run test:e2e
   ```
   - 기준: `01-hanging-stand` · `02-gallery-triptych` 양쪽에서 CC0 샘플 아트워크 교체 전/후 캡처 일치, 유휴 수렴 후 `rAF` 호출 `0회`, 스테이지당 네트워크 전송량 `< 2.5 MB`, 뒷면 텍스트 비반전 확인, `prefers-reduced-motion` 정지 합성 확인, 4K PNG 및 60fps WebM 익스포트 스모크 통과.
4. **저작권 방화벽 게이트**:
   ```powershell
   npm run check:copyright
   ```
   - 기준: 워킹 트리 및 Git 전체 이력에서 금지 브랜드명, 유료/미확인 폰트명, 원본 브랜드 파일 `0건`.

---

## 10. 2단계 착수 전 검토 요청 사항

1. **패키지 관리자**: 로컬 전역 `pnpm` shim이 손상되어 있어 표준 **npm workspaces**로 구성할 예정입니다. 이대로 진행해도 될까요?
2. **`02-gallery-triptych` 조명 모드**: 강체 액자 특성상 6-포즈 중복 대신 `static-irradiance` (3×1 내측 라벳 그림자) + 실시간 슬라이딩 `glaze-refl.webp` 유리 반사(`< 0.75 MB`)를 기본 채택했습니다. (필요 시 추후 `--pose-sweep` 옵션으로 확장 가능)
3. **`01-hanging-stand` 클린룸 고유 치수**: 레퍼런스 정점·비례 복제를 피하기 위해 패널 `104 × 82 mm` (6단), 스택 `104 × 82 × 28 mm`의 고유 건축 비례를 설계했습니다.
4. **색공간/톤매핑 정합**: 콘크리트 플레이트와 동적 시트의 경계 이음새를 최소화하기 위해 시트 셰이더에 오픈소스 해석적 `AgX` 톤매퍼를 기본 적용하고, 포스터 원색 보존 옵션을 함께 제공할 예정입니다.
5. **참고 드라이브 보충 문서 확인**: 1단계 조사 중 참고 드라이브의 보충 문서(`00 보충...` Google Doc)가 일시적 Drive API 분당 쿼터 초과(`403 rateLimitExceeded`)로 아직 열람되지 않았습니다. 해당 문서에 반드시 반영해야 할 추가 제약이나 요청 사항이 있다면 회신 시 함께 알려주시거나, 2단계 전 재열람을 지시해 주세요.
