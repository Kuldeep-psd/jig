// Hand-written tools used when there is no THESYS_API_KEY yet: a clock and a water lily in steps, plus two
// other subjects. The first three are offered on the empty canvas. Each is the kind of program the model writes: a Tool whose handles make one step.
/** `asks` is what the model is asked for, when that says more than the words on the button. */
export type SampleTool = { prompt: string; asks?: string; match: RegExp; program: string };

/** One ring of the water lily: eight two-tone petals, turned half a petal when `turned` is 1. */
const ring = (
  title: string,
  length: number,
  width: number,
  turned: 0 | 1,
  [petal, inside]: [string, string],
  ideas: string[],
) => `root = Reply(tool, ideas)
tool = Tool("${title}", "Pull a tip to make the petals longer, and drag round the ring for how many.", [petals], [long, wide, howMany], [petalTint, insideTint], "Add petals", [Assumed($count, [{value: 8, label: "8 petals"}, {value: 6, label: "6 petals"}, {value: 12, label: "12 petals"}])])
$count = 8
$length = ${length}
$width = ${width}
$petalColor = "${petal}"
$insideColor = "${inside}"
petals = Radial($count, 500, 500, [outer, inner], 0, ${turned ? "180 / $count" : "0"})
outer = Shape([[500, 500, 0, 0], [500 - $width / 2, 500 - $length * 0.58, 0, 0 - $length * 0.22], [500, 500 - $length, 0, 0], [500 + $width / 2, 500 - $length * 0.58, 0, $length * 0.22]], true, true, $petalColor)
inner = Shape([[500, 500 - $length * 0.1, 0, 0], [500 - $width * 0.17, 500 - $length * 0.52, 0, 0 - $length * 0.2], [500, 500 - $length * 0.86, 0, 0], [500 + $width * 0.17, 500 - $length * 0.52, 0, $length * 0.2]], true, true, $insideColor)
long = LengthHandle($length, 500, 500, ${turned ? "180 / $count" : "0"}, "Petal length", 100, 480)
wide = WidthHandle($width, ${turned ? "@PolarX(500, $length * 0.58, 180 / $count), @PolarY(500, $length * 0.58, 180 / $count), 180 / $count + 90" : "500, 500 - $length * 0.58, 90"}, "Petal width", 40, 320)
howMany = CountHandle($count, 500, 500, $length * 0.3, 4, 16, "Petals")
petalTint = Swatches($petalColor, ["${petal}", "#8a4fd0", "#f0a030", "#f7f3ea"], "Petal colour")
insideTint = Swatches($insideColor, ["${inside}", "#c79cf0", "#ffd27a", "#ffffff"], "Inside colour")
ideas = ${JSON.stringify(ideas)}`;

export const SAMPLE_TOOLS: SampleTool[] = [
  {
    prompt: "A clock face",
    match: /\b(faces?|dials?|bezels?)\b|\bclock$/i,
    program: `root = Reply(tool, ideas)
tool = Tool("Clock face", "Drag the knob to size the face. Set the rim and the dial colour below.", [face], [size], [rim, paper], "Add face", [Assumed($paper, [{value: "#ffffff", label: "White dial"}, {value: "#f4f1ea", label: "Cream dial"}, {value: "#111111", label: "Black dial"}])])
$r = 440
$rim = 22
$paper = "#ffffff"
face = Circle(500, 500, $r, $paper, "#111111", $rim)
size = RadiusHandle($r, 500, 500, "Face", 100, 490, 135)
rim = Slider($rim, 0, 60, 1, "Rim")
paper = Swatches($paper, ["#ffffff", "#f4f1ea", "#e9eaec", "#111111"], "Dial")
ideas = ["hour marks around the rim", "two hands set to now", "a red second hand"]`,
  },
  {
    prompt: "A water lily",
    asks: "A water lily from above, built up in rings. Start with the outer ring: 8 long, wide, pointed petals in deep pink, each with a slimmer, lighter petal inside it, and no outlines. After it come shorter, paler rings on top, then a golden centre.",
    match: /\b(lily|lilies|lotus|flowers?|petals?|blossoms?)\b/i,
    program: ring(
      "Outer petals",
      410,
      190,
      0,
      ["#e0457b", "#f0709b"],
      ["a shorter, paler ring of petals on top", "a golden centre"],
    ),
  },
  {
    prompt: "A sunburst",
    match: /\b(sun|sunburst|starburst|burst|rays)\b/i,
    program: `root = Reply(tool)
tool = Tool("Sunburst", "Pull a ray's tip to set how far they reach, and drag round the ring for how many.", [rays, core], [howMany, reach, coreSize], [color], "Add sunburst", [Assumed($n, [{value: 16, label: "16 rays"}, {value: 8, label: "8 rays"}, {value: 32, label: "32 rays"}])])
$n = 16
$reach = 380
$core = 130
$color = "#f2a516"
rays = Radial($n, 500, 500, [Shape([[500 - 26, 500 - $core + 10], [500, 500 - $reach], [500 + 26, 500 - $core + 10]], true, false, $color)])
core = Circle(500, 500, $core, $color)
howMany = CountHandle($n, 500, 500, $core + 40, 4, 40, "Rays")
reach = LengthHandle($reach, 500, 500, 0, "Reach", 160, 480)
coreSize = RadiusHandle($core, 500, 500, "Core", 40, 300, 135)
color = Swatches($color, ["#f2a516", "#ff4f00", "#e30613", "#111111"], "Colour")`,
  },
  {
    prompt: "A shorter, paler ring of petals on top",
    match: /\bpaler ring\b/i,
    program: ring(
      "Middle petals",
      350,
      165,
      1,
      ["#f58fb0", "#fbb3c8"],
      ["blush petals inside that", "a golden centre"],
    ),
  },
  {
    prompt: "Blush petals inside that",
    match: /\bblush\b/i,
    program: ring(
      "Inner petals",
      270,
      128,
      0,
      ["#fbc4d4", "#fde0e8"],
      ["small cream petals in the middle", "a golden centre"],
    ),
  },
  {
    prompt: "Small cream petals in the middle",
    match: /\bcream petals\b/i,
    program: ring("Heart petals", 185, 90, 1, ["#fff0e6", "#ffe0b8"], ["a golden centre"]),
  },
  {
    prompt: "A golden centre",
    match: /\bgolden cent(re|er)$/i,
    program: `root = Reply(tool)
tool = Tool("Centre", "Size the disc by its edge, and drag round the ring for more dots.", [disc, dots], [size, howMany], [discTint, dotTint], "Add centre", [Assumed($dots, [{value: 12, label: "12 dots"}, {value: 8, label: "8 dots"}, {value: 18, label: "18 dots"}])])
$r = 52
$dots = 12
$discColor = "#ffc83d"
$dotColor = "#e08f10"
disc = Circle(500, 500, $r, $discColor)
dots = Radial($dots, 500, 500, [Circle(500, 500 - $r * 0.65, $r * 0.1, $dotColor)])
size = RadiusHandle($r, 500, 500, "Centre", 30, 150, 45)
howMany = CountHandle($dots, 500, 500, $r + 50, 6, 24, "Dots")
discTint = Swatches($discColor, ["#ffc83d", "#ffe08a", "#f58a1f"], "Centre colour")
dotTint = Swatches($dotColor, ["#e08f10", "#b86a00", "#8a4a00"], "Dot colour")`,
  },
  {
    prompt: "A symmetric leaf",
    match: /\b(leaf|leaves|plants?|foliage)\b/i,
    program: `root = Reply(tool)
tool = Tool("Leaf", "Both halves mirror each other; the midrib runs down the middle.", [leaf, vein], [long, wide, widest, veinTip, veinWide], [leafTint, veinTint], "Add leaf", [Assumed($leafColor, [{value: "#3f8f4a", label: "Summer green"}, {value: "#c9a227", label: "Autumn gold"}, {value: "#b5462e", label: "Autumn red"}])])
$leafLength = 580
$leafWidth = 270
$leafWidest = 250
$leafColor = "#3f8f4a"
$veinLength = 480
$veinWidth = 6
$veinColor = "#ffffff"
leaf = Mirror("vertical", 500, [Shape([[500, 790], [500 - $leafWidth / 2, 790 - $leafWidest], [500, 790 - $leafLength]], true, true, $leafColor)])
vein = Line(500, 790, 500, 790 - $veinLength, $veinColor, $veinWidth)
long = LengthHandle($leafLength, 500, 790, 0, "Leaf length", 200, 700)
wide = WidthHandle($leafWidth, 500, 790 - $leafWidest, 90, "Leaf width", 40, 700)
widest = LengthHandle($leafWidest, 500, 790, 0, "Widest point", 60, $leafLength - 60)
veinTip = LengthHandle($veinLength, 500, 790, 0, "Vein length", 60, 580)
veinWide = WidthHandle($veinWidth, 500, 790 - $veinLength * 0.2, 90, "Vein width", 1, 40)
leafTint = Swatches($leafColor, ["#3f8f4a", "#7bb662", "#c9a227", "#b5462e"], "Leaf colour")
veinTint = Swatches($veinColor, ["#ffffff", "#cfe8c9", "#1f4d2b"], "Vein colour")`,
  },
  {
    prompt: "Swiss railway hour bars and minute ticks",
    match: /\b(ticks?|marks?|bars?|index|indices)\b/i,
    program: `root = Reply(tool)
tool = Tool("Hour and minute marks", "Pull the bar at 12 to set how long they are, and the edge of the dial for its size.", [hours, minutes], [edge, hourIn, minIn], [hourW, minW], "Add marks", [Assumed($hourW, [{value: 30, label: "Bold bars"}, {value: 8, label: "Fine lines"}])])
$outer = 400
$hourLen = 110
$minLen = 32
$hourW = 30
$minW = 10
hours = Radial(12, 500, 500, [Rect(500 - $hourW / 2, 500 - $outer, $hourW, $hourLen, 0, "#111111")])
minutes = Radial(60, 500, 500, [Rect(500 - $minW / 2, 500 - $outer, $minW, $minLen, 0, "#111111")], 5)
edge = RadiusHandle($outer, 500, 500, "Outer edge", 100, 480, 45)
hourIn = LengthHandle($hourLen, 500, 500 - $outer, 180, "Hour bars", 10, 300)
minIn = LengthHandle($minLen, @PolarX(500, $outer, 6), @PolarY(500, $outer, 6), 186, "Minute ticks", 4, 150)
hourW = Slider($hourW, 4, 60, 1, "Bar width")
minW = Slider($minW, 2, 30, 1, "Tick width")`,
  },
  {
    prompt: "Numerals, like a school clock",
    match: /\b(numerals?|numbers?|digits?|roman|school)\b/i,
    program: `root = Reply(tool)
tool = Tool("Numerals", "Drag the knob in or out to place the numbers. Pick a style and size below.", [nums], [ring], [style, size], "Add numerals")
$nr = 320
$style = "arabic"
$size = 80
nums = RadialLabels($style == "roman" ? ["XII", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI"] : ["12", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11"], 500, 500, $nr, $size, "#111111", 600, $style == "roman" ? "serif" : "sans")
ring = RadiusHandle($nr, 500, 500, "Numerals", 100, 460, 15)
style = SegmentedControl($style, [{value: "arabic", label: "1 2 3"}, {value: "roman", label: "I II III"}])
size = Slider($size, 30, 140, 1, "Size")`,
  },
  {
    prompt: "Bold hour and minute hands set to now",
    match: /\b(hands?|time)\b/i,
    program: `root = Reply(tool)
tool = Tool("Hour and minute hands", "Take a hand by its tip to turn and stretch it. Or switch on the current time.", [hourHand, minuteHand], [hourTurn, hourTip, minTurn, minTip], [hourW, minW, now], "Add hands")
$hourA = 300
$minA = 60
$secA = 0
$hourLen = 250
$minLen = 370
$hourW = 44
$minW = 34
hourHand = Bar(500, 500, $hourA, $hourLen, $hourW, 90, $hourW * 0.8, "#111111")
minuteHand = Bar(500, 500, $minA, $minLen, $minW, 90, $minW * 0.75, "#111111")
hourTurn = AngleHandle($hourA, 500, 500, $hourLen * 0.55, "Hour", 0.5)
hourTip = LengthHandle($hourLen, 500, 500, $hourA, "Hour length", 100, 400)
minTurn = AngleHandle($minA, 500, 500, $minLen * 0.6, "Minute", 6)
minTip = LengthHandle($minLen, 500, 500, $minA, "Minute length", 150, 440)
hourW = Slider($hourW, 10, 80, 1, "Hour width")
minW = Slider($minW, 8, 70, 1, "Minute width")
now = FollowTime($hourA, $minA, $secA, "Set to now", true)`,
  },
  {
    prompt: "A red Swiss second hand",
    match: /\bsecond hand\b/i,
    program: `root = Reply(tool)
tool = Tool("Second hand", "Turn it by the knob, slide the disc along the hand, and size the disc by its edge.", [secHand, disc, hub], [secTurn, discAt, discSize], [color], "Add second hand", [Assumed($red, [{value: "#e30613", label: "Swiss red"}, {value: "#ff4f00", label: "Orange"}, {value: "#111111", label: "Black"}])])
$secA = 90
$secLen = 300
$discR = 34
$red = "#e30613"
secHand = Bar(500, 500, $secA, $secLen, 10, 120, 10, $red)
disc = Circle(@PolarX(500, $secLen, $secA), @PolarY(500, $secLen, $secA), $discR, $red)
hub = Circle(500, 500, 16, $red)
secTurn = AngleHandle($secA, 500, 500, $secLen * 0.5, "Second", 6)
discAt = LengthHandle($secLen, 500, 500, $secA, "Disc", 150, 420)
discSize = RadiusHandle($discR, @PolarX(500, $secLen, $secA), @PolarY(500, $secLen, $secA), "Disc size", 8, 70, 90)
color = Swatches($red, ["#e30613", "#ff4f00", "#111111"], "Colour")`,
  },
];

// Checked from the end, so the most specific clock step (second hand) wins over "hand", and face is last.
export const sampleFor = (prompt: string) =>
  [...SAMPLE_TOOLS].reverse().find((s) => s.match.test(prompt.trim()));
