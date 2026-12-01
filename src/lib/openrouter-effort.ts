import type { ModelRuntime } from '@earendil-works/pi-coding-agent'

/**
 * With OpenRouter, its Auto Router picks the model and the reasoning effort
 * within the cost preference the workspace set in OpenRouter (Settings →
 * Routing). Pi sends `reasoning.effort` for any reasoning model (its default
 * level is "medium", and "off" becomes "none"), which pins the effort and can
 * leave the router no admissible model. Marked as non-reasoning, the auto
 * entry sends no reasoning field; reasoning text in replies is still read.
 */
export function letOpenRouterChooseEffort(runtime: Pick<ModelRuntime, 'getModels' | 'registerProvider'>): void {
  const models = runtime.getModels('openrouter')
  const auto = models.find((m) => m.id === 'auto' || m.id === 'openrouter/auto')
  if (!auto || !auto.reasoning) return
  runtime.registerProvider('openrouter', { models: models.map((m) => (m === auto ? { ...m, reasoning: false } : { ...m })) as never })
}
