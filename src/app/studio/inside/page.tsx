import { generateSystemPrompt } from "@openuidev/lang-core";
import type { Metadata } from "next";

import openuiSpec from "@/generated/spec.json";
import studioSpec from "@/generated/studio-spec.json";
import { STUDIO_MODEL } from "@/lib/studio/model";

import "../base.css";
import "../studio.css";
import "./inside.css";
import Inside, { type Catalog } from "./inside";

export const metadata: Metadata = {
  title: "Inside Jig",
  description: "The components Jig is built from, running live, and how a request becomes a tool.",
};

type Spec = { components: Record<string, { signature: string; description: string }>; componentGroups: { name: string; components: string[] }[]; functions: Record<string, { signature: string; description: string }> };
const catalog = ({ components, componentGroups, functions }: Spec): Catalog => ({
  groups: componentGroups.map((g) => ({ name: g.name, components: g.components.map((name) => ({ name, ...components[name] })) })),
  functions: Object.entries(functions).map(([name, f]) => ({ name, ...f })),
});

export default function InsidePage() {
  const { promptOptions, ...library } = studioSpec;
  return (
    <Inside
      studio={catalog(studioSpec as unknown as Spec)}
      openui={catalog(openuiSpec as unknown as Spec)}
      rules={promptOptions.additionalRules}
      // The same call /api/studio makes, so this is word for word what the model is sent.
      prompt={generateSystemPrompt({ cloud: true, library, promptOptions } as never)}
      model={STUDIO_MODEL === "anthropic/claude-sonnet-5.5" ? "Claude Sonnet 5.5" : STUDIO_MODEL}
    />
  );
}
