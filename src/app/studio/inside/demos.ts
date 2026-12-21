// One small working program per component, run live on the Inside page. scripts/check-studio.ts checks that
// every component has one and that it parses.

/** Wraps statements as a Tool: names starting with knob go on the canvas, with ctl in the panel, the rest are drawn. */
function tool(title: string, hint: string, body: string) {
  const names = body
    .split("\n")
    .map((l) => l.split(" = ")[0])
    .filter((n) => !n.startsWith("$"));
  const of = (kind: "knob" | "ctl" | "") =>
    names.filter((n) => (kind ? n.startsWith(kind) : !/^(knob|ctl)/.test(n))).join(", ");
  return `root = Reply(tool)\ntool = Tool("${title}", "${hint}", [${of("")}], [${of("knob")}], [${of("ctl")}], "Add")\n${body}`;
}
const art = (body: string) => tool("Demo", "Drag the knobs.", body);
const FLOWER = `$petals = 8
$reach = 330
petals = Radial($petals, 500, 500, [Ellipse(500, 500 - $reach / 2 - 60, 60, $reach / 2, "#f2a516")])
core = Circle(500, 500, 90, "#141517")
knobCount = CountHandle($petals, 500, 500, 440, 3, 16, "Petals")
knobReach = LengthHandle($reach, 500, 440, 0, "Reach", 150, 380)`;

/** Jig's own components. */
export const STUDIO_DEMOS: Record<string, string> = {
  Tool: tool(
    "Flower",
    "Drag along the ring for more petals, and pull a tip for how far they reach.",
    FLOWER,
  ),
  Compare: `root = Reply(cmp)
cmp = Compare("Pick a flower", "Each one opens as the same tool, so it stays editable.", tool, [a, b])
${tool("Flower", "Drag along the ring for more petals, and pull a tip for how far they reach.", FLOWER).split("\n").slice(1).join("\n")}
a = Option("Daisy", {petals: 14, reach: 340})
b = Option("Clover", {petals: 4, reach: 260})`,
  Canvas: "root = Reply(size)\nsize = Canvas(1500, 1000)",

  Circle: art(`$r = 260
dot = Circle(500, 500, $r, "#f2a516")
knob = RadiusHandle($r, 500, 500, "Radius", 60, 460)`),
  Ellipse: art(`$wide = 380
$tall = 220
egg = Ellipse(500, 500, $wide, $tall, "#f2a516")
knobWide = LengthHandle($wide, 500, 500, 90, "Wide", 60, 450)
knobTall = LengthHandle($tall, 500, 500, 0, "Tall", 60, 450)`),
  Polygon: art(`$sides = 5
$r = 380
badge = Polygon(500, 500, $r, $sides, "#f2a516")
knobSides = CountHandle($sides, 500, 500, $r * 0.6, 3, 12, "Sides")
knobSize = RadiusHandle($r, 500, 500, "Size", 100, 460, -360 / $sides)`),
  Rect: art(`$w = 600
$h = 400
box = Rect(500 - $w / 2, 500 - $h / 2, $w, $h, 40, "#f2a516")
knobW = WidthHandle($w, 500, 500, 90, "Width", 100, 900)
knobH = WidthHandle($h, 500, 500, 0, "Height", 100, 900)`),
  Line: art(`$x = 780
$y = 260
stroke = Line(200, 740, $x, $y, "#141517", 40)
knob = PointHandle($x, $y, "End")`),
  Path: art(`$y = 180
arch = Path("M 150 700 Q 500 " + $y + " 850 700", "none", "#141517", 40)
knob = PointHandle(500, $y, "Bend")`),
  Shape: art(`$pts = [[500, 180], [780, 420], [680, 780], [320, 780], [220, 420]]
pebble = Shape($pts, true, true, "#f2a516")
knob = PointsHandle($pts, "Edge")`),
  Text: art(`$size = 190
$words = "Hello"
word = Text(500, 500, $words, $size, "#141517", 700)
knob = LengthHandle($size, 500, 500, 0, "Size", 60, 320)
ctl = TextField($words, "Words")`),
  Bar: art(`$turn = 40
hand = Bar(500, 500, $turn, 360, 60, 110, 36, "#141517")
knob = AngleHandle($turn, 500, 500, 300, "Turn")`),
  Group: art(`$turn = 20
key = Group([Circle(500, 330, 130, "none", "#141517", 60), Rect(470, 460, 60, 360, 0, "#141517"), Rect(530, 700, 110, 50, 0, "#141517")], "rotate(" + $turn + " 500 500)")
knob = AngleHandle($turn, 500, 500, 430, "Turn")`),
  Cut: art(`$x = 630
$y = 420
moon = Cut([Circle(480, 520, 320, "#f2a516")], [Circle($x, $y, 270)])
knob = PointHandle($x, $y, "Bite")`),
  Radial: art(`$n = 12
rays = Radial($n, 500, 500, [Rect(475, 130, 50, 190, 25, "#f2a516")])
knob = CountHandle($n, 500, 500, 420, 3, 36, "Rays")`),
  Mirror: art(`$pts = [[500, 250], [330, 170], [170, 330], [260, 560], [500, 800]]
heart = Mirror("vertical", 500, [Shape($pts, true, true, "#f2a516")])
knob = PointsHandle($pts, "Left half")`),
  Repeat: art(`$gap = 140
dots = Repeat(6, $gap, 0, [Circle(150, 500, 50, "#141517")])
knob = LengthHandle($gap, 150, 640, 90, "Gap", 60, 160)`),
  Along: art(`$pts = [[130, 640], [380, 300], [620, 700], [870, 360]]
trail = Along($pts, 12, [Circle(0, 0, 30, "#141517")])
knob = PointsHandle($pts, "Line")`),
  Backdrop: art(`$horizon = 560
sky = Backdrop("#bcdcff")
sea = Backdrop("#2f6fb5", $horizon)
knob = PointHandle(500, $horizon, "Horizon")`),
  RadialLabels: art(`$r = 340
hours = RadialLabels(["12", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11"], 500, 500, $r, 80, "#141517", 600)
knob = RadiusHandle($r, 500, 500, "Ring", 180, 430, 15)`),
  Show: art(`$style = "dots"
dots = Show($style == "dots", [Radial(12, 500, 500, [Circle(500, 170, 34, "#141517")])])
bars = Show($style == "bars", [Radial(12, 500, 500, [Rect(485, 130, 30, 130, 0, "#141517")])])
ctl = SegmentedControl($style, [{value: "dots", label: "Dots"}, {value: "bars", label: "Bars"}])`),

  PointHandle: art(`$x = 640
$y = 360
sun = Circle($x, $y, 150, "#f2a516")
knob = PointHandle($x, $y, "Sun")`),
  PointsHandle: art(`$pts = [[160, 620], [360, 300], [620, 660], [840, 340]]
wave = Shape($pts, false, true, "none", "#141517", 36)
knob = PointsHandle($pts, "Point")`),
  RadiusHandle: art(`$r = 280
ring = Circle(500, 500, $r, "none", "#141517", 50)
knob = RadiusHandle($r, 500, 500, "Ring", 80, 450)`),
  AngleHandle: art(`$turn = 60
needle = Bar(500, 500, $turn, 340, 40, 0, 12, "#141517")
hub = Circle(500, 500, 50, "#141517")
knob = AngleHandle($turn, 500, 500, 420, "Needle", 15)`),
  LengthHandle: art(`$len = 520
pencil = Rect(440, 850 - $len, 120, $len, 20, "#f2a516")
knob = LengthHandle($len, 500, 850, 0, "Length", 120, 720)`),
  WidthHandle: art(`$w = 120
road = Line(100, 500, 900, 500, "#141517", $w, "butt")
knob = WidthHandle($w, 500, 500, 0, "Width", 20, 500)`),
  CountHandle: art(`$n = 6
teeth = Radial($n, 500, 500, [Circle(500, 260, 70, "#141517")])
knob = CountHandle($n, 500, 500, 420, 2, 12, "How many")`),

  Slider: art(`$w = 40
ring = Circle(500, 500, 280, "none", "#141517", $w)
ctl = Slider($w, 4, 160, 1, "Line width")`),
  SegmentedControl: art(`$font = "serif"
letter = Text(500, 500, "Ag", 420, "#141517", 600, $font)
ctl = SegmentedControl($font, [{value: "serif", label: "Serif"}, {value: "sans", label: "Sans"}, {value: "mono", label: "Mono"}])`),
  Swatches: art(`$colour = "#3f8f4a"
leaf = Mirror("vertical", 500, [Shape([[500, 160], [300, 400], [330, 660], [500, 840]], true, true, $colour)])
ctl = Swatches($colour, ["#3f8f4a", "#c9a227", "#b5462e", "#141517"], "Colour")`),
  TextField: art(`$words = "Open"
sign = Rect(130, 330, 740, 340, 60, "#141517")
word = Text(500, 505, $words, 180, "#ffffff", 700)
ctl = TextField($words, "Sign")`),
  FollowTime: art(`$h = 300
$m = 60
$s = 180
face = Circle(500, 500, 400, "#ffffff", "#141517", 24)
hour = Bar(500, 500, $h, 220, 40, 60, 30, "#141517")
minute = Bar(500, 500, $m, 330, 28, 60, 20, "#141517")
second = Bar(500, 500, $s, 340, 10, 80, 10, "#b5462e")
ctl = FollowTime($h, $m, $s, "Follow the current time")`),
};
/** Components with nothing to run on their own, and why. */
export const STUDIO_NOTES: Record<string, string> = {
  Reply:
    "Every reply is a Reply holding one thing: a Tool, a Compare, a Canvas, a Draw, an Edit, a Command or an Ask. It also says whether it adds a step or changes one, and which.",
  Option: "Each choice in the Compare above is one Option.",
  Forms:
    "The forms a part could take, like a round, square or hexagonal dial. All of them are in the tool, so switching doesn't ask the model.",
  Assumed:
    "Something Jig decided for you, as a row of options above the canvas. Picking one sets a value, so it doesn't ask the model.",
  Edit: "Changes steps that are already in the drawing, in one undo step. It holds any of the eight actions below.",
  Values: "Gives steps new values, only for values their tools have.",
  Recolour: "Swaps one colour for another, wherever the steps use it.",
  Move: "Moves, resizes and turns steps together.",
  Copy: "Duplicates steps.",
  Order: "Puts steps in front of or behind others.",
  Hide: "Hides steps, or shows them again.",
  GroupSteps: "Keeps steps together as one group, or takes them out of it.",
  Delete: "Deletes steps.",
  Command: "Presses one of Jig's own buttons: undo, redo, open a step, add, discard or export.",
  Ask: "Asks one short question when a request could go either way, or when Jig can't do it.",
};

/** OpenUI's built-in components, with the library they come from. */
export const OPENUI_DEMOS: Record<string, string> = {
  Col: `root = Col([Text("First"), Text("Second"), Text("Third")], 2)`,
  Row: `root = Row([Badge("One"), Badge("Two"), Badge("Three")], 2)`,
  Box: `root = Box([Text("A box with padding, a border and round corners")], "col", 2, 4, null, "lg", true)`,
  Grid: `root = Grid([Card([Text("1")]), Card([Text("2")]), Card([Text("3")]), Card([Text("4")])], 2)`,
  Card: `root = Card([Title("Pasta night", "md"), Text("Serves 4, 25 minutes")])`,
  Carousel: `root = Carousel([Card([Title("Mon", "sm"), Text("Sunny")]), Card([Title("Tue", "sm"), Text("Cloudy")]), Card([Title("Wed", "sm"), Text("Rain")])], 130)`,
  Popover: `root = Popover("What is a kerf?", "The width of material a saw blade removes.")`,
  Divider: `root = Col([Text("Above"), Divider(), Text("Below")])`,
  Spacer: `root = Row([Text("Left"), Spacer(), Text("Right")])`,
  Title: `root = Col([Title("Large title", "xl"), Title("Card title", "md")])`,
  Text: `root = Text("A paragraph with **bold**, *italic* and \`code\`.")`,
  Caption: `root = Caption("Updated 5 minutes ago")`,
  Label: `root = Label("Delivery address")`,
  Badge: `root = Row([Badge("Ready", "success"), Badge("Late", "danger"), Badge("New", "info")], 2)`,
  Link: `root = Link("OpenUI documentation", "https://www.openui.com/docs")`,
  List: `root = List(["Measure twice", "Cut once", "Sand the edges"], "number")`,
  ListItem: `root = List([ListItem("Doors open", "Coffee in the hall", "9:00"), ListItem("First talk", "Main stage", "9:30")], null, true)`,
  Markdown: `root = Markdown("### Notes\\n- Works with **lists**\\n- and headings")`,
  Quote: `root = Quote("Less, but better.", "Dieter Rams")`,
  Code: `root = Code("const area = w * h;", "js")`,
  Math: `root = Math("a^2 + b^2 = c^2")`,
  Button: `root = Row([Button("Add one", @Set($n, $n + 1)), Text("Clicked " + $n + " times")], 3)\n$n = 0`,
  IconButton: `root = Row([IconButton("minus", @Set($n, $n - 1), "Fewer"), Text($n + ""), IconButton("plus", @Set($n, $n + 1), "More")], 3)\n$n = 4`,
  Pressable: `root = Pressable([Text($on ? "Selected" : "Click to select")], @Set($on, !$on), $on, 4)\n$on = false`,
  Input: `root = Col([Input($name, "Name", "text", "Your name"), Text("Hello " + $name)])\n$name = "Ada"`,
  TextArea: `root = TextArea($note, "Note", "Write something", 3)\n$note = ""`,
  Select: `root = Select($size, ["Small", "Medium", "Large"], "Size")\n$size = "Medium"`,
  SegmentedControl: `root = SegmentedControl($view, ["Day", "Week", "Month"])\n$view = "Week"`,
  Slider: `root = Slider($level, 0, 100, 5, "Volume", "%")\n$level = 60`,
  Checkbox: `root = Checkbox($done, "Water the plants", true)\n$done = false`,
  RadioGroup: `root = RadioGroup($pace, ["Relaxed", "Packed"], "Pace", "pills")\n$pace = "Relaxed"`,
  DatePicker: `root = DatePicker($day, "Delivery day")\n$day = "2026-12-20"`,
  Timer: `root = Timer($left, "Steep the tea")\n$left = 180`,
  Form: `root = Form([Input($email, "Email"), Button("Sign up", @ToAssistant("Sign me up"))])\n$email = ""`,
  Icon: `root = Row([Icon("map-pin", "lg"), Icon("sun", "lg"), Icon("scissors", "lg")], 3)`,
  Table: `root = Table(["Part", "Size"], [["Face", 440], ["Rim", 22], ["Hand", 370]])`,
  Chart: `root = Chart("bar", [{day: "Mon", cups: 3}, {day: "Tue", cups: 5}, {day: "Wed", cups: 2}], "day", ["cups"], null, null, 160)`,
  Flashcard: `root = Flashcard("What does OpenUI Lang describe?", "An interface, one line per part.", "Tap to flip")`,
  Celebration: `root = Col([Button("Celebrate", @Set($won, true)), Celebration($won)])\n$won = false`,
  Svg: `root = Svg([Rect(10, 10, 80, 50), Circle(140, 35, 25)], "0 0 180 70", "A rectangle and a circle")`,
  Circle: `root = Svg([Circle(90, 35, 28)], "0 0 180 70", "A circle")`,
  Ellipse: `root = Svg([Ellipse(90, 35, 60, 25)], "0 0 180 70", "An ellipse")`,
  Rect: `root = Svg([Rect(40, 10, 100, 50, null, null, null, null, 8)], "0 0 180 70", "A rectangle")`,
  Line: `root = Svg([Line(20, 60, 160, 10)], "0 0 180 70", "A line")`,
  Path: `root = Svg([Path("M 20 60 C 60 -20 120 90 160 10")], "0 0 180 70", "A curve")`,
  Polyline: `root = Svg([Polyline("20,60 60,15 100,50 160,10")], "0 0 180 70", "A zigzag")`,
  Polygon: `root = Svg([Polygon("90,8 130,62 50,62")], "0 0 180 70", "A triangle")`,
  SvgText: `root = Svg([SvgText("Label", 90, 42, 24, null, "middle")], "0 0 180 70", "A text label")`,
  G: `root = Svg([G([Rect(65, 10, 50, 50)], "rotate(20 90 35)")], "0 0 180 70", "A turned square")`,
  HtmlView: `root = HtmlView("<p style='font:16px sans-serif'>A sandboxed page.</p><button onclick='this.textContent=Date()'>What time is it?</button>", 110)`,
};
export const OPENUI_NOTES: Record<string, string> = {
  Image:
    "Shows a photo from a web address. Not run here, so this page loads nothing from other sites.",
  YouTube: "Embeds a YouTube video. Not run here, so this page loads nothing from other sites.",
};
