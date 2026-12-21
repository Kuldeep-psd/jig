// Hand-written tools used when there is no THESYS_API_KEY yet: a clock in steps, plus two
// non-clock subjects. Each is the kind of program the model writes: a Tool whose handles make one step.
export type SampleTool = { prompt: string; match: RegExp; program: string };

export const SAMPLE_TOOLS: SampleTool[] = [
  {
    prompt: "A clock face",
    match: /\b(faces?|dials?|bezels?)\b|\bclock$/i,
    program: `root = Reply(tool, ideas)
tool = Tool("Clock face", "Drag the knob to size the face. Set the rim and the dial colour below.", [face], [size], [rim, paper], "Add face", [Assumed("White dial", $paper)])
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
    prompt: "A symmetric leaf",
    match: /\b(leaf|leaves|petals?|plants?|foliage)\b/i,
    program: `root = Reply(tool)
tool = Tool("Leaf", "Both halves mirror each other; the midrib runs down the middle.", [leaf, vein], [long, wide, widest, veinTip, veinWide], [leafTint, veinTint], "Add leaf", [Assumed("Mid green", $leafColor), Assumed("White vein", $veinColor)])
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
    prompt: "A sunburst",
    match: /\b(sun|sunburst|starburst|burst|rays)\b/i,
    program: `root = Reply(tool)
tool = Tool("Sunburst", "Drag along the ring to set how many rays, the diamond for how far they reach, the round knob for the core.", [rays, core], [howMany, reach, coreSize], [color], "Add sunburst", [Assumed("16 rays", $n), Assumed("Amber", $color)])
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
    prompt: "Swiss railway hour bars and minute ticks",
    match: /\b(ticks?|marks?|bars?|index|indices)\b/i,
    program: `root = Reply(tool)
tool = Tool("Hour and minute marks", "Drag the diamond at 12 to set how long the bars are, the small one beside it for minute ticks, the round knob for the outer edge.", [hours, minutes], [edge, hourIn, minIn], [hourW, minW], "Add marks", [Assumed("Bold Swiss bars", $hourW)])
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
tool = Tool("Hour and minute hands", "Turn each hand by its round knob and stretch it by the diamond at its tip. Or switch on the current time.", [hourHand, minuteHand], [hourTurn, hourTip, minTurn, minTip], [hourW, minW, now], "Add hands")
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
tool = Tool("Second hand", "Turn it by the knob, slide the disc along the hand, and size the disc by its edge.", [secHand, disc, hub], [secTurn, discAt, discSize], [color], "Add second hand", [Assumed("Swiss red", $red)])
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
