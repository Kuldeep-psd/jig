# Jig

Ask for a part of a drawing, and get the tool for making it. You make the art.

![Jig with a clock in progress: each part is its own step, and the open part has its own knobs on the drawing](docs/jig.png)

Ask an image generator for a clock and you get a clock, finished, take it or leave it. Ask Jig for a clock and you get a tool for making the clock face, with the few knobs that face needs, sitting right on the drawing. Drag them until it looks right. Then ask for the hands.

In a workshop, a jig is a tool you build to make one particular part. That is what the model does here, every time you ask.

## Try it

You need Node.js 22 or later.

```bash
npm install
cp .env.example .env
npm run dev
```

Open http://localhost:3000.

To let the model write the tools, put an OpenUI Gateway key in `.env` as `THESYS_API_KEY`. `npx @openuidev/cli@latest generate-api-key` makes one. The default model is Claude Sonnet 5.5; it uses Gateway credits, or your own Anthropic key added in the [Thesys Console](https://console.thesys.dev/byok). To run Jig free, set `JIG_MODEL=google/gemini-4-hydrogen-free`, which is a little slower. Any other model on the [Gateway list](https://www.openui.com/cloud/gateway/models) can go there too.

Without a key, Jig still opens and runs on a few hand-written sample tools, starting with "a clock face".

### A one-minute tour

1. Ask for `a swiss railway clock`. You get the face, and only the face.
2. Drag a knob on the drawing. The values change in the page, and the model is not called.
3. Click the hands under Next, or ask for `the hands`. The face is saved as its own step, and the hands open with their own knobs.
4. Say `bolder`. The open part changes, and nothing new is added.
5. Ask for `three options for the hands`. They appear on your own drawing, and the one you pick stays editable.
6. Click the first step. The tool that made it opens again.

Steps 4 and 5 need a key. The others also work with the samples.

## Where OpenUI does the work

There is no fixed set of tools behind this. Every tool is an OpenUI Lang program, written for the part you asked for and drawn as it streams in.

- **Its own component library.** `src/lib/studio/library.tsx` defines the shapes, the handles that sit on the artboard, and the few card controls for what can't be dragged. The model picks from these and wires each one to a `$variable`.
- **The interface is the drawing.** The preview shapes read the same `$variables` that the handles write, so dragging redraws straight away with no second model call.
- **One part per reply.** Each reply holds a tool for one part, says whether it changes the open part or starts the next one, and names two or three parts that could follow.
- **A step is a program plus your values.** That is why any step can be reopened, changed by hand or changed by asking.
- **Code checks what code can check.** Knobs that move nothing are removed, a part offered as next is taken out of the current tool, and assumptions the model made are listed so you can change them.

Open http://localhost:3000/studio/inside to see the components running live, the programs behind them, and the full system prompt the model is given.

## Where things are

| File | What it does |
| --- | --- |
| `src/lib/studio/library.tsx` | The component library, and the rules the model follows |
| `src/app/api/studio/route.ts` | Sends a request through OpenUI Gateway and streams the reply back |
| `src/app/studio/studio.tsx` | The studio: steps, undo, the artboard, going into a part |
| `src/lib/studio/program.ts` | Reads, checks and extends programs |
| `src/generated/studio-spec.json` | The library written out for the model, made by `npm run generate` |
| `scripts/check-studio.ts` | Checks the samples, the examples and the rules |

```bash
npm run check      # samples, examples and the one-part rule
npm run typecheck
npm run lint
npm run build
```

## Limits

- The drawing lives in the open tab. Before you reload, add the open part, then export the drawing as SVG.
- Fills are flat colours, with no gradients or pictures.
- The API routes have no sign-in or rate limit. Add both before putting Jig on a public address with your own key.
- `TYPESAFE_API_KEY` is optional. It adds a "did you mean" when a request could be read two ways, and sends the request and the names of your steps to TypeSafe (typesafe.ai).

## Credits

Built with [OpenUI](https://www.openui.com) and [Next.js](https://nextjs.org). Icons are from [Lucide](https://lucide.dev), ISC licence, copyright Lucide Contributors. The typeface is [Inter](https://rsms.me/inter/).
