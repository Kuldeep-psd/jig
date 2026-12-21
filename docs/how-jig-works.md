# How Jig works

You describe something. The model doesn't draw it: it writes a small **tool** for making it, with knobs on the drawing. You drag the knobs until it looks right, and the result is kept as a **step**. Then you ask for the next one.

## The words

Each word means one thing, on screen, in the code and in what the model is told.

| Word           | What it is                                                                                                                             | In the code                      |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| **Drawing**    | Everything made so far: all the steps, in order. Step 1 is at the back.                                                                | `steps`                          |
| **Canvas**     | The white page, and its size. Its centre is always 500,500.                                                                            | `canvas`, `CanvasSize`           |
| **Step**       | One thing you asked for, kept in the sidebar: a program plus the values you set.                                                       | `Step`                           |
| **Group**      | Steps kept together under one name. They are moved, hidden, copied and deleted as one, and always stand next to each other.            | `group` on a `Step`, `groups.ts` |
| **Hidden**     | A step that is still in the drawing but not drawn or exported. While it is open you can see it.                                        | `hidden` on a `Step`             |
| **Tool**       | The knobs and controls for making or changing one step. You see it while the step is open.                                             | `Tool` in a program, `active`    |
| **Piece**      | A named shape inside a step, such as a hand and its hub.                                                                               | `piecesOf`                       |
| **Knob**       | A dot you drag on the drawing. Point at it to see its name and what it changes.                                                        | written by a `…Handle`           |
| **Control**    | A slider, swatch, switch or text box in the panel, for what can't be dragged.                                                          | a tool's `panel`                 |
| **Value**      | A number, colour or word that knobs and controls change. Shapes read it.                                                               | `$names` in a program, `state`   |
| **Position**   | Where a whole step sits: moved, resized or turned, without changing its shape.                                                         | `place`                          |
| **Program**    | The few lines of OpenUI Lang the model writes. A tool is a program that is running.                                                    | `program`                        |
| **Assumption** | Something the model chose because you didn't say, shown above the canvas as a row of options. The one that matches the drawing is lit. | `Assumed`                        |
| **Form**       | One of the shapes a part could take, like a round or square dial. The tool draws all of them, so you can switch.                       | `Forms`                          |
| **Idea**       | A suggestion for the step after this one, shown under Next.                                                                            | `ideas`                          |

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
6. **You drag, or pick another option.** A knob changes a value and the shapes that read it move. The other forms and options came in the same reply, so picking one only changes a value too. The model isn't asked.
7. **You add it, or ask for something else.** Either way the hands become step 2.

You can say the request instead of typing it: press the microphone or ⌥V to start, and Go or ⌥V to send. Jig listens until you press Go, however long you pause, then sends everything you said as one request. The model works out what you settled on, so "no wait, not the face, the hands" is fine. This is `voice.ts`. With a Google key, `api/voice/route.ts` sends the recording to Google's speech model, which hears better than the browser does. The browser's own words are then only a backup, never shown, for when Google can't answer.

Not every request makes a step. The model picks one kind of reply:

| Reply     | When                                                                           | Example                       |
| --------- | ------------------------------------------------------------------------------ | ----------------------------- |
| `Tool`    | Make a step, or change how one looks                                           | "two hands", "make it bolder" |
| `Compare` | Show 2 to 4 options                                                            | "three options for the hands" |
| `Edit`    | Change several steps, or move, copy, reorder, hide, group or delete whole ones | "night colours"               |
| `Command` | Press one of Jig's own buttons                                                 | "undo", "back to the face"    |
| `Canvas`  | Resize the canvas                                                              | "make it 16:9"                |
| `Draw`    | Hand you a drawing tool                                                        | "let me draw it"              |
| `Ask`     | Two readings are equally likely, or Jig can't do it                            | "make the circle red"         |

## Who does what

| The model decides                              | Code guarantees                                                                                                            |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| What a request means and which step it's about | A step that an `Edit` doesn't name can't change                                                                            |
| Which shapes to use                            | Dragging, moving, undo and export don't use the model. They only pause while a reply arrives                               |
| Which knobs you get, and where they sit        | A knob that moves nothing is taken out, and one with no room to be dragged waits until you zoom in                         |
| A length and an angle for a clock hand         | They become one knob on its tip                                                                                            |
| Knobs you can name (length, width), not points | A length knob that points away from its shape is turned round, and mirrored halves are joined into one outline             |
| Colours, sizes and other starting values       | Changing a step starts from the values you set, and keeps each one the reply doesn't change or rename                      |
| What to assume, with which options             | Options stay when you drag or ask for a change. When the model revises a tool, it can't leave out a piece you drew by hand |

A colour you mix stays beside the ones on offer while the tool is open. Ideas stay until there are new ones, and discarding a tool brings back the ones from before it. The drawing survives a reload and the back button, but it belongs to its tab: closing the tab loses it, so the browser asks first.

Nothing in the left column is guaranteed. "Make one part at a time" and "don't put knobs on top of each other" are rules the model is given, and it can still break them. If something must always hold, it belongs in code with a check in `scripts/check-studio.ts`.

## Where to fix things

| What you see                                      | Where to look                                                                                                                                 |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| It fakes a shape, or a change wrecks the shape    | A component is missing or lacks a setting: `library.tsx`                                                                                      |
| A reply comes out blank, or as something else     | `programIn` in `reply.ts`                                                                                                                     |
| It misreads requests, or makes too much at once   | The rules at the end of `library.tsx`, and `route.ts`                                                                                         |
| An edit across steps goes wrong                   | `actions.ts`                                                                                                                                  |
| Pieces, assumptions or hand-drawn shapes go wrong | `program.ts`                                                                                                                                  |
| Going into a piece, or zooming, goes wrong        | `zoom.ts`                                                                                                                                     |
| Talking cuts off, starts late or mishears         | `voice.ts`, and `api/voice/route.ts` with a Google key                                                                                        |
| Hiding, grouping or reordering steps goes wrong   | `groups.ts` for the rules, `steps.tsx` for the list                                                                                           |
| Selecting or dragging steps goes wrong            | `studio.tsx`, `select.tsx`, and `draw.tsx` for the frame                                                                                      |
| Something looks wrong                             | `base.css` for buttons, fields and sliders, `studio.css` for the layout, `Knob` in `library.tsx` for knobs, and `knobs.ts` for where they fit |

The first row is the one to remember. A pentagon once came out as triangles, because there was no polygon to use. Adding one component fixed every shape like it, where another rule would only have fixed the pentagon.

The model is sent a generated copy of `library.tsx`. After changing a component or a rule there, run `npm run generate` or restart `npm run dev`.

## Why it is this way

- **The model writes a tool, not a picture.** A picture has to be asked for again to change it. A tool can be dragged.
- **One step per request.** You shape each one before the next is built on it. Making everything at once was tried, and there was too much to adjust and too little say in it.
- **Edits across steps are named actions.** Having the model rewrite every step would take longer, and could change steps nobody mentioned.
- **Nothing goes missing.** Hiding, moving or deleting one step leaves the tool open on another as it was, with its options and ideas. Undo goes back through both in the order they happened.
- **A new step goes on top, unless it belongs behind.** For a stem or a lily pad, the reply says which step it goes under. It never lands inside a group, where it goes under the whole group instead.
- **A background stays at the back.** It would cover the steps under it, so it can't be moved forward or put in a group.

## Old names

Some older names are still in class names and attributes, because renaming them is risky and nobody sees them: `.st-layer` and `data-layer` are steps, `data-part` and `.ts-parts` are pieces, `.st-board` is the canvas, and `.ts-card` is the panel's contents. `Group` in a program is a component that turns or fades shapes together inside one step, not a group of steps; the model's action for that is `GroupSteps`. In the rules for the model, "part" has its everyday meaning, as in "the first part of a lighthouse". It becomes a step.

When you add or rename something, change this page in the same commit.
