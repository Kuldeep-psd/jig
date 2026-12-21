/** Writes the tools. Any Gateway model works: set JIG_MODEL to change it. */
export const STUDIO_MODEL = process.env.JIG_MODEL || "anthropic/claude-sonnet-5.5";
/** Turns speech into words, on Google's own API. */
export const SPEECH_MODEL = "gemini-transcribe-1";
