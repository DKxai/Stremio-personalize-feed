// Fixed destinations. Keys never enter a manifest, browser response or prompt.
export const models = {
  'gemini-3.1-flash-lite': 'Gemini',
  'gemini-3.6-flash': 'Gemini',
  'azure-translator': 'Azure',
  'gpt-4.1-mini': 'OpenAI',
  'gpt-4.1-nano': 'OpenAI',
} as const;
export type Model = keyof typeof models;
export type Account = {
  model: string;
  provider: (typeof models)[Model];
  key: string;
  region?: string;
};
export type Preferences = {
  model?: Model;
  keys?: Partial<Record<Model, { key: string; region?: string }>>;
};
export function environmentAccount(): Account | undefined {
  const env = process.env;
  const choice =
    env.STUDIO_AI_SUBTITLE_PROVIDER?.trim().toLowerCase() ||
    (env.STUDIO_AZURE_TRANSLATOR_KEY ? 'azure' : 'gemini');
  if (choice === 'azure' && env.STUDIO_AZURE_TRANSLATOR_KEY)
    return {
      model: 'azure-translator',
      provider: 'Azure',
      key: env.STUDIO_AZURE_TRANSLATOR_KEY,
      region: env.STUDIO_AZURE_TRANSLATOR_REGION,
    };
  if (choice === 'gemini' && env.STUDIO_GEMINI_API_KEY)
    return {
      model: 'gemini-3.1-flash-lite',
      provider: 'Gemini',
      key: env.STUDIO_GEMINI_API_KEY,
    };
  if (choice === 'openai' && env.STUDIO_AI_SUBTITLE_KEY)
    return {
      model: env.STUDIO_AI_SUBTITLE_MODEL || 'gpt-4.1-mini',
      provider: 'OpenAI',
      key: env.STUDIO_AI_SUBTITLE_KEY,
    };
}

export function account(
  prefs: Preferences,
  model = prefs.model
): Account | undefined {
  const env = environmentAccount();
  if (!model) return env;
  if (!Object.hasOwn(models, model)) return undefined;
  const saved = prefs.keys?.[model];
  if (saved?.key)
    return {
      model,
      provider: models[model],
      key: saved.key,
      region: saved.region,
    };
  return env?.model === model ? env : undefined;
}
export function describe(prefs: Preferences) {
  const env = environmentAccount();
  return {
    model: prefs.model ?? env?.model ?? 'gemini-3.1-flash-lite',
    options: (Object.keys(models) as Model[]).map((model) => ({
      model,
      provider: models[model],
      saved: !!prefs.keys?.[model]?.key,
      environment: env?.model === model,
      region:
        model === 'azure-translator'
          ? account(prefs, model)?.region
          : undefined,
    })),
  };
}
