namespace MatShape.Services;

/// <summary>
/// The keyboard shortcuts of the editor, the way OnShape has them (Alt+C the search, S the tools at the pointer, Shift+S sketch, Shift+E extrude, Shift+1 … 7 the standard views, arrows turn
/// the view, N straight at the sketch or the chosen face, L / G / C / A / Q / H / V in a sketch, ? this list). The list of the dialog "?" and of the About page; the keys themselves are
/// handled in <c>wwwroot/js/cad/keys.js</c> and <c>sketch-toolbar.js</c> (<c>tests/js/keys.test.mjs</c> keeps them in step) and, for the list of the features, in <c>tree.js</c>.
/// <see cref="Key.Text"/> is a key of the catalog under <c>Keys.</c>.
/// </summary>
public static class KeyMap
{
    public sealed record Key(string Keys, string Text);

    public sealed record Group(string Name, IReadOnlyList<Key> Keys);

    /// <summary>What stands on a key; one with an <c>@</c> has a name in each language (the mouse, the space bar).</summary>
    public static string Label(string key) => key.StartsWith('@') ? Localization.Text.T("Keys." + key[1..]) : key;

    public static readonly IReadOnlyList<Group> Groups =
    [
        new("General",
        [
            new("Alt+C / Ctrl+K", "Search"), new("S", "Quick"), new("Ctrl+Z", "Undo"), new("Ctrl+Y / Ctrl+Shift+Z", "Redo"), new("Enter", "Accept"), new("Esc", "Cancel"), new("?", "Help"),
        ]),
        new("Features",
        [
            new("Shift+S", "Sketch"), new("Shift+E", "Extrude"), new("Shift+W", "Revolve"), new("Shift+F", "Fillet"), new("Shift+C", "Chamfer"), new("Shift+H", "Hole"), new("Shift+P", "Plane"),
            new("M", "Measure"),
        ]),
        new("Assembly", [new("I", "Insert"), new("M", "Fastened")]),
        new("View",
        [
            new("F", "Fit"), new("W", "ZoomWindow"), new("Z / Shift+Z", "Zoom"), new("Alt+Z / Alt+Shift+Z", "Before"), new("N", "NormalTo"), new("Shift+N", "Behind"),
            new("Shift+1", "Front"), new("Shift+2", "Back"), new("Shift+3", "Left"), new("Shift+4", "Right"), new("Shift+5", "Top"), new("Shift+6", "Bottom"), new("Shift+7", "Iso"),
            new("← → ↑ ↓", "Rotate15"), new("Shift+← → ↑ ↓", "Rotate90"), new("Alt+← →", "Roll"),
            new("P", "Planes"), new("Shift+X", "Section"), new("Y", "Hide"), new("Shift+Y", "ShowAll"), new("Shift+I", "Isolate"),
        ]),
        new("Choosing",
        [
            new("@Click", "Choose"), new("@DoubleClick", "EditMaker"), new("@RightClick", "ContextMenu"), new("@CtrlDrag", "Box"), new("@Space", "Clear"),
        ]),
        new("Tree",
        [
            new("Ctrl+F", "TreeFind"), new("↑ ↓", "TreeMove"), new("Shift+↑ ↓", "TreeSeveral"), new("Enter", "TreeEdit"), new("F2", "TreeRename"), new("@Space", "TreeSuppress"),
            new("Alt+↑ ↓", "TreeReorder"), new("← →", "TreeFolder"), new("Del", "TreeDelete"),
        ]),
        new("Sketching",
        [
            new("L", "Line"), new("G", "Rect"), new("R", "CentreRect"), new("C", "Circle"), new("A", "Arc"), new("T", "TangentArc"), new("Shift+F", "RoundCorner"), new("M", "Trim"), new("X", "Extend"),
            new("O", "Offset"), new("U", "Use"), new("D", "Dimension"), new("Q", "Construction"),
            new("I", "Coincident"), new("H", "Horizontal"), new("V", "Vertical"), new("B", "Parallel"), new("Shift+L", "Perpendicular"), new("Shift+T", "Tangent"), new("E", "Equal"),
            new("Shift+M", "Midpoint"), new("Shift+O", "Concentric"),
            new("Ctrl+A", "SelectAll"), new("Del", "Delete"), new("Esc", "SketchEscape"), new("Enter", "FinishSketch"),
        ]),
    ];
}
