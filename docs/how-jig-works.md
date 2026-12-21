# How Jig works

You describe something. The model doesn't draw it: it writes a small **tool** for making it, with knobs on the drawing. You drag the knobs until it looks right, and the result is kept as a **step**. Then you ask for the next one.

## The words

Each word means one thing, on screen, in the code and in what the model is told.

| Word           | What it is                                                                                 | In the code                    |
| -------------- | ------------------------------------------------------------------------------------------ | ------------------------------ |
| **Drawing**    | Everything made so far: all the steps, in order. Step 1 is at the back.                    | `steps`                        |
| **Canvas**     | The white page, and its size. Its centre is always 500,500.                                | `canvas`, `CanvasSize`         |
| **Step**       | One thing you asked for, kept in the sidebar: a program plus the values you set.           | `Step`                         |
| **Tool**       | The knobs and controls for making or changing one step. You see it while the step is open. | `Tool` in a program, `active`  |
| **Piece**      | A named shape inside a step, such as a hand and its hub.                                   | `piecesOf`                     |
| **Knob**       | What you drag on the drawing.                                                              | written by a `…Handle`         |
| **Control**    | A slider, swatch, switch or text box in the panel, for what can't be dragged.              | a tool's `panel`               |
| **Value**      | A number, colour or word that knobs and controls change. Shapes read it.                   | `$names` in a program, `state` |
| **Position**   | Where a whole step sits: moved, resized or turned, without changing its shape.             | `place`                        |
| **Program**    | The few lines of OpenUI Lang the model writes. A tool is a program that is running.        | `program`                      |
| **Assumption** | Something the model chose because you didn't say.                                          | `Assumed`                      |
| **Idea**       | A suggestion for the step after this one, shown under Next.                                | `ideas`                        |

```
Drawing
├── Step 1  Clock face    program + values + position
└── Step 2  Hands         program + values + position
            ├── Piece  hour
            └── Piece  minute
```

Opening a step runs its program again, and that is its tool. That is why every step stays editable.

## What happens to a request

Say the clock face is open and you type "two hands".

1. **The studio collects what the model needs:** the canvas size, the steps with their pieces and measured boxes, the open tool, and the last few requests. This is `ask` in `studio.tsx`.
2. **The server sends it to the model** through OpenUI Gateway, with the component list and the rules, and streams the reply back. This is `route.ts`. The components and rules are in `library.tsx`.
3. **The first line of the reply says which step it is for.** Here it is a new one, so the clock face is saved as step 1. `aimOf` in `reply.ts` reads this while the rest is still arriving.
4. **The tool is drawn as it arrives.** OpenUI's renderer runs each line with the components in `library.tsx`.
5. **Code tidies the finished reply.** `programIn` in `reply.ts` keeps the model's own answer if it works. Gateway can add corrected copies after it, but writes them without knowing what you asked for, so they are only a fallback. `tidied` in `check.ts` takes out knobs that move nothing and assumptions that don't match the drawing.
6. **You drag.** A knob changes a value and the shapes that read it move. The model isn't asked.
7. **You add it, or ask for something else.** Either way the hands become step 2.

You can say the request instead of typing it: press the microphone or ⌥V to start, and Go or ⌥V to send. Jig listens until you press Go, however long you pause, then sends everything you said as one request. The model works out what you settled on, so "no wait, not the face, the hands" is fine. This is `voice.ts`. With a Google key, `api/voice/route.ts` sends the recording to Google's speech model, which hears better than the browser does. The browser's own words are then only a backup, never shown, for when Google can't answer.

Not every request makes a step. The model picks one kind of reply:

| Reply     | When                                                              | Example                       |
| --------- | ----------------------------------------------------------------- | ----------------------------- |
| `Tool`    | Make a step, or change how one looks                              | "two hands", "make it bolder" |
| `Compare` | Show 2 to 4 options                                               | "three options for the hands" |
| `Edit`    | Change several steps, or move, copy, reorder or delete whole ones | "night colours"               |
| `Command` | Press one of Jig's own buttons                                    | "undo", "back to the face"    |
| `Canvas`  | Resize the canvas                                                 | "make it 16:9"                |
| `Draw`    | Hand you a drawing tool                                           | "let me draw it"              |
| `Ask`     | Two readings are equally likely, or Jig can't do it               | "make the circle red"         |

## Who does what

| The model decides                              | Code guarantees                                                                                                |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| What a request means and which step it's about | A step that an `Edit` doesn't name can't change                                                                |
| Which shapes to use                            | Dragging, moving, undo and export don't use the model. They only pause while a reply arrives                   |
| Which knobs you get, and where they sit        | A knob that moves nothing is taken out                                                                         |
| Knobs you can name (length, width), not points | A length knob that points away from its shape is turned round, and mirrored halves are joined into one outline |
| Colours, sizes and other starting values       | Changing a step keeps the values you set, unless the reply renames them or changes their starting values       |
| What to assume, and what to suggest next       | When the model revises a tool, it can't leave out a piece you drew by hand                                     |

Nothing in the left column is guaranteed. "Make one part at a time" and "don't put knobs on top of each other" are rules the model is given, and it can still break them. If something must always hold, it belongs in code with a check in `scripts/check-studio.ts`.

## Where to fix things

| What you see                                      | Where to look                                                                                                  |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| It fakes a shape, or a change wrecks the shape    | A component is missing or lacks a setting: `library.tsx`                                                       |
| A reply comes out blank, or as something else     | `programIn` in `reply.ts`                                                                                      |
| It misreads requests, or makes too much at once   | The rules at the end of `library.tsx`, and `route.ts`                                                          |
| An edit across steps goes wrong                   | `actions.ts`                                                                                                   |
| Pieces, assumptions or hand-drawn shapes go wrong | `program.ts`                                                                                                   |
| Going into a piece, or zooming, goes wrong        | `zoom.ts`                                                                                                      |
| Talking cuts off, starts late or mishears         | `voice.ts`, and `api/voice/route.ts` with a Google key                                                         |
| Selecting or dragging steps goes wrong            | `studio.tsx`, `select.tsx`, and `draw.tsx` for the frame                                                       |
| Something looks wrong                             | `base.css` for buttons, fields and sliders, `studio.css` for the layout, and `Knob` in `library.tsx` for knobs |

The first row is the one to remember. A pentagon once came out as triangles, because there was no polygon to use. Adding one component fixed every shape like it, where another rule would only have fixed the pentagon.

The model is sent a generated copy of `library.tsx`. After changing a component or a rule there, run `npm run generate` or restart `npm run dev`.

## Why it is this way

- **The model writes a tool, not a picture.** A picture has to be asked for again to change it. A tool can be dragged.
- **One step per request.** You shape each one before the next is built on it. Making everything at once was tried, and there was too much to adjust and too little say in it.
- **Edits across steps are named actions.** Having the model rewrite every step would take longer, and could change steps nobody mentioned.

## Old names

Some older names are still in class names and attributes, because renaming them is risky and nobody sees them: `.st-layer` and `data-layer` are steps, `data-part` and `.ts-parts` are pieces, `.st-board` is the canvas, and `.ts-card` is the panel's contents. In the rules for the model, "part" has its everyday meaning, as in "the first part of a lighthouse". It becomes a step.

When you add or rename something, change this page in the same commit.
