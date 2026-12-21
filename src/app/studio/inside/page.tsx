import { generateSystemPrompt, type LibrarySpec } from "@openuidev/lang-core";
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

const catalog = ({ components, componentGroups = [], functions = {} }: LibrarySpec): Catalog => ({
  groups: componentGroups.map((g) => ({
    name: g.name,
    components: g.components.map((name) => ({ name, ...components[name] })),
  })),
  functions: Object.entries(functions).map(([name, f]) => ({ name, ...f })),
});

export default function InsidePage() {
  const { promptOptions, ...library } = studioSpec;
  return (
    <Inside
      studio={catalog(studioSpec)}
      openui={catalog(openuiSpec)}
      rules={promptOptions.additionalRules}
      // The same call /api/studio makes, so this is word for word what the model is sent.
      prompt={generateSystemPrompt({ cloud: true, library, promptOptions })}
      model={STUDIO_MODEL === "anthropic/claude-sonnet-5.5" ? "Claude Sonnet 5.5" : STUDIO_MODEL}
    />
  );
}
