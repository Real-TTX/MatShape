using MatShape.Services.Models;

namespace MatShape.Tests;

/// <summary>What the server lets into the database as the content of a Part Studio.</summary>
public sealed class StudioContentTests
{
    [Fact]
    public void The_empty_content_is_valid() => Assert.Null(StudioContent.Validate(StudioContent.Empty));

    [Fact]
    public void A_real_history_is_valid()
    {
        const string json = """
            {"features":[
              {"id":"s1","type":"sketch","name":"Sketch 1","params":{"plane":{"kind":"std","name":"top"},"entities":[{"id":"r","t":"rect","a":[0,0],"b":[10,5]}]}},
              {"id":"e1","type":"extrude","name":"Extrude 1","suppressed":false,"params":{"sketch":"s1","depth":"10","op":"new"}}
            ],"parts":{"e1":{"name":"Plate","color":"#9fb3c8"}},"rollback":null}
            """;
        Assert.Null(StudioContent.Validate(json));
        Assert.Equal(2, StudioContent.CountFeatures(json));
    }

    [Fact]
    public void Drawings_and_assemblies_are_tabs_of_their_own()
    {
        Assert.Null(StudioContent.Validate(StudioContent.ForKind("drawing")));
        Assert.Null(StudioContent.Validate(StudioContent.ForKind("assembly")));
        Assert.Null(StudioContent.ForKind(null));
        Assert.NotNull(StudioContent.Validate("""{"features":[],"drawing":[]}"""));
    }

    [Fact]
    public void Fillets_and_chamfers_are_known()
    {
        const string json = """
            {"features":[
              {"id":"s1","type":"sketch","params":{"plane":{"kind":"std","name":"top"},"entities":[{"id":"r","t":"rect","a":[0,0],"b":[10,5]}]}},
              {"id":"e1","type":"extrude","params":{"sketch":"s1","depth":"10","op":"new"}},
              {"id":"f1","type":"fillet","params":{"edges":[{"part":"e1","faces":["e1:end","e1:r.0"],"at":[5,0,10]}],"radius":"2"}},
              {"id":"c1","type":"chamfer","params":{"edges":[{"part":"e1","face":"e1:start"}],"mode":"two","distance":"1","distance2":"2","flip":false}}
            ],"parts":{},"rollback":null}
            """;
        Assert.Null(StudioContent.Validate(json));
    }

    [Theory]
    [InlineData("")]
    [InlineData("not json")]
    [InlineData("[]")]
    [InlineData("""{"parts":{}}""")]
    [InlineData("""{"features":{}}""")]
    [InlineData("""{"features":[{"type":"sketch"}]}""")]
    [InlineData("""{"features":[{"id":"a","type":"virus"}]}""")]
    [InlineData("""{"features":[{"id":"a","type":"sketch"},{"id":"a","type":"sketch"}]}""")]
    [InlineData("""{"features":[{"id":"a","type":"sketch","params":[]}]}""")]
    [InlineData("""{"features":[],"parts":[]}""")]
    [InlineData("""{"features":[],"rollback":"x"}""")]
    public void Anything_else_is_refused(string json) => Assert.NotNull(StudioContent.Validate(json));

    [Fact]
    public void Too_much_is_refused()
    {
        var features = string.Join(',', Enumerable.Range(0, StudioContent.MaxFeatures + 1).Select(i => $$"""{"id":"f{{i}}","type":"variable"}"""));
        Assert.Equal("too many features", StudioContent.Validate($$"""{"features":[{{features}}]}"""));
        Assert.Equal("too large", StudioContent.Validate($$"""{"features":[],"x":"{{new string('a', StudioContent.MaxBytes)}}"}"""));
    }

    [Fact]
    public void A_new_Part_Studio_has_the_format_of_today_and_old_ones_keep_theirs()
    {
        Assert.Contains($"\"format\":{StudioContent.CurrentFormat}", StudioContent.Empty, StringComparison.Ordinal);
        Assert.Equal(2, StudioContent.CurrentFormat);
        Assert.Null(StudioContent.Validate("""{"features":[]}"""));
        Assert.Null(StudioContent.Validate("""{"format":1,"features":[]}"""));
        Assert.NotNull(StudioContent.Validate("""{"format":0,"features":[]}"""));
        Assert.NotNull(StudioContent.Validate("""{"format":"2","features":[]}"""));
        Assert.NotNull(StudioContent.Validate("""{"format":2.5,"features":[]}"""));
    }

    [Theory]
    [InlineData("moveface", """{"faces":[{"part":"e1","face":"e1:end"}],"distance":"2","flip":false}""")]
    [InlineData("deleteface", """{"faces":[{"part":"e1","face":"e1:end"}]}""")]
    [InlineData("fpattern", """{"features":["h1"],"kind":"linear","dir":"x","distance":"20","count":"3"}""")]
    [InlineData("fmirror", """{"features":["h1"],"plane":{"kind":"std","name":"right"}}""")]
    [InlineData("replaceface", """{"faces":[{"part":"e1","face":"e1:end"}],"target":{"kind":"std","name":"top"},"offset":"0"}""")]
    [InlineData("thicken", """{"faces":[{"part":"e1","face":"e1:end"}],"thickness":"2","op":"new"}""")]
    [InlineData("curvepattern", """{"parts":["e1"],"curves":[{"sketch":"s1"}],"count":"5","spacing":"equal"}""")]
    [InlineData("axis", """{"kind":"line","ref":"z"}""")]
    [InlineData("point", """{"kind":"point","point":{"origin":true},"dx":"0","dy":"0","dz":"0"}""")]
    [InlineData("helix", """{"kind":"axis","axis":"z","radius":"10","by":"pitchturns","pitch":"2","turns":"5"}""")]
    [InlineData("curve", """{"kind":"points","points":[{"origin":true}]}""")]
    [InlineData("derived", """{"source":12,"configuration":null,"parts":null}""")]
    public void The_features_of_the_exact_kernel_are_known(string type, string parameters)
        => Assert.Null(StudioContent.Validate($$$"""{"format":2,"features":[{"id":"x","type":"{{{type}}}","params":{{{parameters}}}}]}"""));

    [Theory]
    [InlineData("""{"parts":{"a":{"name":"Plate","color":"#ff0000","material":"steel","density":7.85,"opacity":0.5,"metalness":1,"roughness":0.4,"faces":{"a:end":{"color":"#00ff00"}}}}}""")]
    [InlineData("""{"parts":{"a":{"material":{"name":"Oak"},"faces":[]}}}""")]
    [InlineData("""{"views":[{"id":"v1","name":"Front"}],"configurations":[{"id":"c1","name":"Long"}],"configuration":"c1","table":{"columns":[]}}""")]
    [InlineData("""{"views":{},"configurations":{},"configuration":null,"table":[]}""")]
    public void Materials_views_and_configurations_are_allowed(string more) => Assert.Null(StudioContent.Validate(With(more)));

    [Theory]
    [InlineData("""{"parts":{"a":"red"}}""")]
    [InlineData("""{"parts":{"a":{"name":5}}}""")]
    [InlineData("""{"parts":{"a":{"opacity":2}}}""")]
    [InlineData("""{"parts":{"a":{"opacity":"0.5"}}}""")]
    [InlineData("""{"parts":{"a":{"density":-1}}}""")]
    [InlineData("""{"parts":{"a":{"material":7}}}""")]
    [InlineData("""{"parts":{"a":{"faces":"all"}}}""")]
    [InlineData("""{"views":"all"}""")]
    [InlineData("""{"configurations":3}""")]
    [InlineData("""{"configuration":[1]}""")]
    [InlineData("""{"table":true}""")]
    public void Of_the_wrong_type_or_size_they_are_refused(string more) => Assert.NotNull(StudioContent.Validate(With(more)));

    [Fact]
    public void Too_many_views_or_configurations_are_refused()
    {
        string List(string name, int count) => $$"""{"{{name}}":[{{string.Join(',', Enumerable.Repeat("{}", count))}}]}""";
        Assert.Null(StudioContent.Validate(With(List("views", StudioContent.MaxViews))));
        Assert.NotNull(StudioContent.Validate(With(List("views", StudioContent.MaxViews + 1))));
        Assert.NotNull(StudioContent.Validate(With(List("configurations", StudioContent.MaxConfigurations + 1))));
    }

    /// <summary>PostgreSQL cannot keep the character 0 in its JSON: it is refused with a reason instead of an error of the database.</summary>
    [Fact]
    public void A_text_the_database_cannot_keep_is_refused()
    {
        Assert.NotNull(StudioContent.Validate("""{"features":[{"id":"a","type":"variable","name":"x\u0000y"}]}"""));
        Assert.Null(StudioContent.Validate("""{"features":[{"id":"a","type":"variable","name":"x\\u0000y"}]}"""));
    }

    /// <summary>Half a character (a name cut in the middle of an emoji): the database refuses it, so the reason has to come before.</summary>
    [Theory]
    [InlineData("""{"features":[{"id":"a","type":"variable","name":"x\ud83d"}]}""")]
    [InlineData("""{"features":[{"id":"a","type":"variable","name":"x","params":{"note":"\ude00"}}]}""")]
    [InlineData("""{"features":[{"id":"a\ud83dx","type":"variable"}]}""")]
    [InlineData("""{"features":[],"parts":{"a":{"name":"\ud83d\ud83d\ude00"}}}""")]
    [InlineData("""{"features":[],"parts":{"\ud83d":{"n":1}}}""")]
    public void Half_a_character_is_refused(string json) => Assert.NotNull(StudioContent.Validate(json));

    [Theory]
    [InlineData("""{"features":[{"id":"a","type":"variable","name":"\ud83d\ude00"}]}""")]
    [InlineData("""{"features":[{"id":"a","type":"variable","name":"\\ud83d"}]}""")]
    [InlineData("""{"features":[{"id":"a","type":"variable","name":"\\\\ud83dcff"}]}""")]
    [InlineData("""{"features":[{"id":"a","type":"variable","name":"\uD83D\uDE00\u00e4"}]}""")]
    public void A_whole_one_is_fine(string json) => Assert.Null(StudioContent.Validate(json));

    private static string With(string more) => """{"features":[],""" + more[1..];

    [Fact]
    public void Units_are_known()
    {
        Assert.True(ModelUnits.IsUnit("in"));
        Assert.False(ModelUnits.IsUnit("ft"));
        Assert.Equal(25.4, ModelUnits.Millimetres("in"));
    }
}

/// <summary>The list of the keyboard shortcuts has its texts in both languages.</summary>
public sealed class KeyMapTests
{
    [Fact]
    public void Every_shortcut_has_its_text()
    {
        foreach (var group in MatShape.Services.KeyMap.Groups)
        {
            Assert.True(MatShape.Localization.TextCatalog.Entries.ContainsKey("Keys." + group.Name), group.Name);
            foreach (var key in group.Keys)
            {
                Assert.True(MatShape.Localization.TextCatalog.Entries.ContainsKey("Keys." + key.Text), key.Text);
            }
        }
    }
}
