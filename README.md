# Jig

Ask for a part of a drawing, and get the tool for making it. You make the art.

![A clock being drawn in Jig. Each part is a step in the sidebar, and the open part has its own knobs on the drawing.](docs/jig.png)

In a workshop, a jig is a tool you build to make one particular part. Here the model builds it. Ask for a clock and you get a tool for the clock's face, with a knob on the drawing for its size and a slider for its rim. Drag until it looks right, then ask for the hands. The face is saved as a step, and the hands arrive with knobs of their own.

Jig is built with [OpenUI](https://www.openui.com). None of the tools are written in advance: each one is a short OpenUI Lang program that the model writes for the part you asked for.

## Run it

You need Node.js 22.12 or later.

```bash
npm install
cp .env.example .env
npm run dev
```

Open http://localhost:3000.

Without an API key, Jig runs on a few hand-written sample tools. "A clock face", "a symmetric leaf" and "a sunburst" are good ones to start with.

To have the model write the tools, create an OpenUI Gateway key with `npx @openuidev/cli@latest generate-api-key` and save it in `.env` as `THESYS_API_KEY`. The default model is Claude Sonnet 5.5, which needs [Gateway credits](https://www.openui.com/docs/gateway/pricing-credits) or your own provider key. To use a free model, add this line too:

```bash
JIG_MODEL=google/gemini-4-hydrogen-free
```

Any other model on the [Gateway list](https://www.openui.com/cloud/gateway/models) works the same way.

## Try this

1. Ask for `a swiss railway clock`. You get its face, and nothing else yet.
2. Drag the knob on the rim. The drawing follows, with no call to the model.
3. Pick the hands from the suggestions under the prompt. The face becomes step 1.
4. Say `bolder`. The hands change, and no step is added.
5. Ask for `three options for the hands`. You see all three on your own drawing, and the one you choose keeps its knobs.
6. Click the face in the sidebar. The tool that made it opens again, with the values you left.

You can also draw by hand, resize the canvas, talk instead of typing, and export the result as SVG.

## How it works

This is a shortened version of the clock face sample:

```
root = Reply(tool, ideas)
tool = Tool("Clock face", "Drag the knob to size the face.", [face], [size], [rim], "Add face")
$r = 440
$rim = 22
face = Circle(500, 500, $r, "#ffffff", "#111111", $rim)
size = RadiusHandle($r, 500, 500, "Face", 100, 490, 135)
rim = Slider($rim, 0, 60, 1, "Rim")
ideas = ["hour marks around the rim", "two hands set to now", "a red second hand"]
```

The circle reads `$r` and the knob writes it. That shared variable is the whole connection between a control and the drawing, so once the program has arrived, dragging never waits for the model.

A saved step is this program plus the values you set. Clicking a step runs the program again, which is why every part stays editable by hand or by asking.

The model is told to make one part per reply and to say whether it changes the open part or starts the next one. Code then checks what it can. It removes knobs that move nothing, drops claims about assumptions that don't match the drawing, and keeps anything you drew by hand when the model revises a tool.

Open http://localhost:3000/studio/inside to see every component running, the program behind each one, and the full system prompt.

## Where things are

| Path                             |                                                                               |
| -------------------------------- | ----------------------------------------------------------------------------- |
| `src/lib/studio/library.tsx`     | The components the model can use, and the rules and examples it is given      |
| `src/app/api/studio/route.ts`    | Sends a request to OpenUI Gateway and streams the program back                |
| `src/app/studio/studio.tsx`      | The studio: steps, undo, selection and requests                               |
| `src/app/studio/zoom.ts`         | Going into one part of a tool and back out                                    |
| `src/lib/studio/program.ts`      | Reads and edits programs: names, parts, assumptions, drawings made by hand    |
| `src/lib/studio/check.ts`        | Finds mistakes the parser can't, such as a knob that is off the canvas        |
| `src/lib/studio/samples.ts`      | The tools used without a key                                                  |
| `src/generated/studio-spec.json` | The library as the model sees it. `npm run generate` writes it; don't edit it |
| `scripts/check-studio.ts`        | The checks behind `npm run check`                                             |

Before you commit:

```bash
npm run check
npm run typecheck
npm run lint
npm run format:check
```

`npm run check` runs every sample, prompt example and Inside demo through the OpenUI parser, then tests the rules above. It needs no key.

## Limits

- The drawing lives in the open tab. Reloading clears it, so export first.
- Fills are flat colours. There are no gradients or images.
- The API routes have no sign-in or rate limit. Add both before you put Jig online with your own key.
- Setting `TYPESAFE_API_KEY` is optional. It lets Jig offer the other reading when a request is unclear, and sends each request to [TypeSafe](https://typesafe.ai) with the title and part names of the open tool, or the names of your steps when none is open.

## Credits

Icons are from [Lucide](https://lucide.dev) (ISC licence, copyright Lucide Contributors). The typeface is [Inter](https://rsms.me/inter/).
