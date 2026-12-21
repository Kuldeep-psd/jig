// Measured: on low effort Sonnet writes these programs almost without thinking (about 5s in all, against 10s for the free Gemini 4 Hydrogen). JIG_MODEL in .env swaps it for any Gateway model.
export const STUDIO_MODEL = process.env.JIG_MODEL || "anthropic/claude-sonnet-5.5";
