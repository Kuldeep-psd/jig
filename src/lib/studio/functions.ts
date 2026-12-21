import { defineFunction } from "@openuidev/lang-core";
import { z } from "zod/v4";

import { cos, polar, sin } from "./geometry";

/** The functions a program can call, on top of OpenUI's own: @Sin, @Cos, @PolarX and @PolarY. */
export const functions = [
  defineFunction({
    name: "Sin",
    description: "Sine of an angle in degrees",
    params: z.object({ degrees: z.number() }),
    returns: z.number(),
    fn: ({ degrees }) => sin(degrees),
  }),
  defineFunction({
    name: "Cos",
    description: "Cosine of an angle in degrees",
    params: z.object({ degrees: z.number() }),
    returns: z.number(),
    fn: ({ degrees }) => cos(degrees),
  }),
  defineFunction({
    name: "PolarX",
    description: "x of the point distance from cx at angle (degrees clockwise from 12 o'clock)",
    params: z.object({ cx: z.number(), distance: z.number(), angle: z.number() }),
    returns: z.number(),
    fn: ({ cx, distance, angle }) => polar(cx, 0, distance, angle)[0],
  }),
  defineFunction({
    name: "PolarY",
    description: "y of the point distance from cy at angle (degrees clockwise from 12 o'clock)",
    params: z.object({ cy: z.number(), distance: z.number(), angle: z.number() }),
    returns: z.number(),
    fn: ({ cy, distance, angle }) => polar(0, cy, distance, angle)[1],
  }),
];
