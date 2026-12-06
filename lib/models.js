const NON_TEXT_MODEL = /(embed|embedding|rerank|whisper|transcri|\btts\b|text-to-speech|speech|asr|moderation|dall-?e|stable-?diffusion|flux|sdxl|image-?gen|video-?gen|audio-?gen|sora|veo)/i;

export function normalizeModel(value) {
  if (!value || typeof value !== "object") return null;
  const provider = String(value.provider ?? value.providerId ?? "").trim();
  const id = String(value.id ?? value.modelId ?? value.model ?? "").trim();
  if (!provider || !id) return null;
  const input = Array.isArray(value.input)
    ? value.input.map(String)
    : Array.isArray(value.modalities?.input)
      ? value.modalities.input.map(String)
      : [];
  return {
    provider,
    id,
    name: String(value.name ?? value.label ?? id).trim() || id,
    contextWindow: Math.max(0, Number(value.contextWindow ?? value.context_window ?? 0) || 0),
    maxOutputTokens: Math.max(0, Number(value.maxOutputTokens ?? value.max_output_tokens ?? 0) || 0),
    input,
    effortOptions: Array.isArray(value.effortOptions)
      ? value.effortOptions.map(String)
      : [],
    isCurrent: value.isCurrent === true,
  };
}

export function usableTextModels(models) {
  const list = Array.isArray(models) ? models : [];
  return list
    .map(normalizeModel)
    .filter(Boolean)
    .filter((model) => {
      if (NON_TEXT_MODEL.test(model.id) || NON_TEXT_MODEL.test(model.name)) return false;
      if (!model.input.length) return true;
      return model.input.includes("text");
    })
    .sort((left, right) => {
      if (left.provider !== right.provider) return left.provider.localeCompare(right.provider);
      return left.name.localeCompare(right.name);
    });
}

export function modelKey(provider, id) {
  return `${provider}\u0000${id}`;
}

export function findModel(models, provider, id) {
  const wanted = modelKey(provider, id);
  return usableTextModels(models).find((model) => modelKey(model.provider, model.id) === wanted) || null;
}

export function pickDefaultModel(models) {
  const usable = usableTextModels(models);
  return usable.find((model) => model.isCurrent) || usable[0] || null;
}

export function supportsEffort(model, effort) {
  if (!effort) return false;
  if (!model || !Array.isArray(model.effortOptions) || !model.effortOptions.length) return true;
  return model.effortOptions.includes(effort);
}
