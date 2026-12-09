import type { CameraPresetId } from "./schema.js";
import { createStage, type StageController } from "./stage-controller.js";

export interface HydrateOptions {
  stagesBaseUrl?: string;
}

/**
 * Declarative embed entry point: discovers all `[data-plinth-stage]` containers
 * and mounts live 3D mockup stages configured via `data-plinth-*` attributes.
 */
export async function hydrateEmbeds(
  root: ParentNode = document,
  options: HydrateOptions = {},
): Promise<StageController[]> {
  const baseUrl = (options.stagesBaseUrl ?? "/stages").replace(/\/+$/, "");
  const nodes = Array.from(root.querySelectorAll<HTMLElement>("[data-plinth-stage]"));
  const mounted: StageController[] = [];

  for (const el of nodes) {
    const stageId = el.dataset.plinthStage?.trim();
    if (!stageId) continue;
    const manifestUrl = `${baseUrl}/${stageId}/stage.json`;
    const controller = await createStage(el, manifestUrl);

    const preset = el.dataset.plinthPreset as CameraPresetId | undefined;
    if (preset === "wide" || preset === "hero" || preset === "detail") {
      controller.setCameraPreset(preset);
    }
    if (el.dataset.plinthGsm) {
      const gsm = Number(el.dataset.plinthGsm);
      if (Number.isFinite(gsm)) controller.setPaperWeight(gsm);
    }
    if (el.dataset.plinthGlare) {
      const glare = Number(el.dataset.plinthGlare);
      if (Number.isFinite(glare)) controller.setGlassGlare(glare);
    }
    if (el.dataset.plinthBreeze === "true") {
      controller.setBreeze(true);
    }

    // Optional slot URLs: data-plinth-slot-front-1="https://..."
    for (const slot of controller.manifest.slots) {
      const attrName = `data-plinth-slot-${slot.id}`;
      const imgUrl = el.getAttribute(attrName);
      if (imgUrl) {
        await controller.setArtwork(slot.id, imgUrl);
      }
    }

    mounted.push(controller);
  }

  return mounted;
}

if (typeof document !== "undefined") {
  const autoRun = () => {
    if (document.querySelector("[data-plinth-stage]")) {
      void hydrateEmbeds(document);
    }
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", autoRun, { once: true });
  } else {
    autoRun();
  }
}
