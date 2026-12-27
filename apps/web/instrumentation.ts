/**
 * Next.js instrumentation hook: starts OpenTelemetry with the Langfuse span processor and registers the
 * Langfuse AI SDK 7 integration. Does nothing unless LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY and
 * LANGFUSE_BASE_URL are all set (no SDK import, no network).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (!(process.env.LANGFUSE_PUBLIC_KEY && process.env.LANGFUSE_SECRET_KEY && process.env.LANGFUSE_BASE_URL)) return;
  const [{ NodeSDK }, { LangfuseSpanProcessor }, { LangfuseVercelAiSdkIntegration }, { registerTelemetry }, maskLib] = await Promise.all([
    import("@opentelemetry/sdk-node"),
    import("@langfuse/otel"),
    import("@langfuse/vercel-ai-sdk"),
    import("ai"),
    import("./lib/langfuse-mask"),
  ]);
  const { langfuseMask, scrubSpanInPlace } = maskLib;
  // The processor's `mask` only covers langfuse.* input/output/metadata attributes; the AI SDK integration also
  // writes gen_ai.* attributes, so every span attribute is scrubbed before the processor sees it.
  class ScrubbingLangfuseSpanProcessor extends LangfuseSpanProcessor {
    override onEnd(span: any) {
      try { scrubSpanInPlace(span); } catch { /* never block export on a scrub bug; mask still applies */ }
      super.onEnd(span);
    }
  }
  const processor = new ScrubbingLangfuseSpanProcessor({
    mask: langfuseMask,
    environment: process.env.LANGFUSE_TRACING_ENVIRONMENT || undefined,
  });
  (globalThis as any).__twiggyLangfuseProcessor = processor; // used by lib/langfuse.ts to forceFlush via after()
  // No host/process resource detectors: they would attach host name, OS user and command line to every span.
  process.env.OTEL_SERVICE_NAME ||= "twiggy-web";
  new NodeSDK({ spanProcessors: [processor], resourceDetectors: [] }).start();
  registerTelemetry(new LangfuseVercelAiSdkIntegration());
}
