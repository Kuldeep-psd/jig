# Jig

Prompting is a poor way to make things: Jig builds what you describe with a control for every part, so you can grab, drag and fine-tune it by hand.

![Someone asks for a water lily and gets a ring of petals with knobs on it. They drag a petal's length, ask for a second ring and a golden centre, then add a lily pad, which goes under the flower.](docs/demo.gif)

<!-- The launch video goes here: edit this file on github.com and drag the .mp4 onto the next line. -->

1. **Ask for one part.** Jig doesn't hand you a finished picture. The model writes a small tool for that part, with knobs on the drawing.
2. **Shape it by hand.** Drag a knob and the drawing follows at once, without asking the model again.
3. **Ask for the next part.** The first is kept as a step you can reopen at any time, with its knobs where you left them.

| Shape it by hand                                                 | Ask for options                                                                       | Change everything at once                                                              |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| ![A petal's length being dragged on the drawing](docs/shape.png) | ![Three styles of clock hands shown side by side on the same clock](docs/options.png) | ![A clock turned dark, with pale marks and an orange second hand](docs/everything.png) |
| "a water lily", then a drag                                      | "three options for the hands"                                                         | "night colours"                                                                        |

In a workshop, a jig is a tool you build to make one particular part. Here the model builds it. None of the tools are written in advance: each one is a short [OpenUI](https://www.openui.com) Lang program, written for what you asked for.

## Run it

You need Node.js 22.12 or later.

```bash
npm install
cp .env.example .env
npm run dev
```

Open http://localhost:3000.

Without an API key, Jig runs on a few hand-written sample tools. "A clock face", "a water lily" and "a sunburst" are good ones to start with.

To have the model write the tools, create an OpenUI Gateway key with `npx @openuidev/cli@latest generate-api-key` and save it in `.env` as `THESYS_API_KEY`. The default model is Claude Sonnet 5.5, which needs [Gateway credits](https://www.openui.com/docs/gateway/pricing-credits) or your own provider key. To use a free model, add this line too:

```bash
JIG_MODEL=google/gemini-4-hydrogen-free
```

Any other model on the [Gateway list](https://www.openui.com/cloud/gateway/models) works the same way.

You can also talk to Jig: press the microphone or ⌥V (Alt+V on Windows), say what you want, and press Go or the same key again. It uses the browser's own speech recognition, which needs no key. For better hearing, add a free [Google AI Studio key](https://aistudio.google.com/apikey) as `GEMINI_API_KEY`. OpenUI Gateway has no speech to text yet. On Google's free tier, recordings may be used to improve its products, and an app offered in the EEA, Switzerland or the UK needs the paid tier ([terms](https://ai.google.dev/gemini-api/terms)).

## Try this

1. Ask for `a swiss railway clock`. You get its face, and nothing else yet.
2. Drag the knob on the rim. The drawing follows, with no call to the model.
3. Pick the hands from the suggestions above the text box. The face becomes step 1.
4. Say `bolder`. The hands change, and no step is added.
5. Ask for `three options for the hands`. You see all three on your own drawing, and the one you choose keeps its knobs.
6. Click the face in the sidebar. The tool that made it opens again, with the values you left.
7. Ask for `night colours`. Every step changes, and one undo brings them all back.

Everything can be handled directly too. Drag a shape to move it, or its corners to resize it. Arrow keys nudge, pinching zooms, and the usual shortcuts copy, paste, duplicate and undo. In the sidebar, drag a step to reorder it, double-click it to rename it, hide it or delete it. Shift-click several to group them. Clicking away puts a tool down.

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

A saved step is this program plus the values you set. Clicking a step runs the program again, which is why every step stays editable by hand or by asking.

[How Jig works](docs/how-jig-works.md) explains the rest on one page: what each word means, what happens to a request, what the model decides and what code guarantees, and where to fix things.

Open http://localhost:3000/studio/inside to see every component running, the program behind each one, and the full system prompt.

## Where things are

| Path                             |                                                                               |
| -------------------------------- | ----------------------------------------------------------------------------- |
| `src/lib/studio/library.tsx`     | The components the model can use, and the rules and examples it is given      |
| `src/app/api/studio/route.ts`    | Sends a request to OpenUI Gateway and streams the program back                |
| `src/app/studio/voice.ts`        | Listening, and `src/app/api/voice/route.ts` for Google's speech model         |
| `src/app/studio/studio.tsx`      | The studio: steps, undo, selection and requests                               |
| `src/app/studio/zoom.ts`         | Going into one piece of a step and back out                                   |
| `src/lib/studio/program.ts`      | Reads and edits programs: names, pieces, assumptions, drawings made by hand   |
| `src/lib/studio/actions.ts`      | Carries out changes to steps that are already in the drawing                  |
| `src/lib/studio/groups.ts`       | Keeps groups together, and decides where a new or moved step lands            |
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

`npm run check` runs every sample, prompt example and Inside demo through the OpenUI parser, then tests the code in `src/lib/studio`. It needs no key.

## Limits

- The drawing lives in the open tab. It survives a reload, but closing the tab loses it, so export it first.
- It is made for a computer with a mouse or trackpad, not a phone.
- Fills are flat colours. There are no gradients or images.
- One request can reshape one step. Colours, values, position and order can change on many steps at once.
- The API routes have no sign-in or rate limit. Add both before you put Jig online with your own key.

## Credits

Icons are from [Lucide](https://lucide.dev) (ISC licence, copyright Lucide Contributors). The typeface is [Inter](https://rsms.me/inter/).

## Licence

[MIT](LICENSE), copyright Kuldeep Singh. Libraries, icons and the typeface keep their own licences.

Made by [Kuldeep Singh](https://kuldes.com).
