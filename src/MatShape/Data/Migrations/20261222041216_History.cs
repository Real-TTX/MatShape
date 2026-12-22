using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace MatShape.Data.Migrations
{
    /// <summary>
    /// The continuous history of the Part Studios (StudioChange), and how much a version holds in columns of its own: a list of versions no longer reads their contents. The versions there
    /// are get their numbers here. What the log of the AI runs kept of the models of people is taken out: it is for administrators, who have no right to see them.
    /// </summary>
    public partial class History : Migration
    {
        private const string CountVersions = """
            UPDATE "ModelVersion" v SET
              "StudioCount" = CASE WHEN jsonb_typeof(v."Content") = 'array' THEN jsonb_array_length(v."Content") ELSE 0 END,
              "FeatureCount" = COALESCE((
                SELECT SUM(CASE WHEN jsonb_typeof(t -> 'content' -> 'features') = 'array' THEN jsonb_array_length(t -> 'content' -> 'features') ELSE 0 END)
                FROM jsonb_array_elements(CASE WHEN jsonb_typeof(v."Content") = 'array' THEN v."Content" ELSE '[]'::jsonb END) t), 0);
            """;

        private const string ForgetLoggedModels = """
            UPDATE "AiRunStep" SET "Text" = regexp_replace("Text", 'The Part Studio now \(JSON\):\n[^\n]*', E'The Part Studio now (JSON):\n[not kept]')
            WHERE "Text" LIKE '%The Part Studio now (JSON):%';
            """;

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "FeatureCount",
                table: "ModelVersion",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<int>(
                name: "StudioCount",
                table: "ModelVersion",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.Sql(CountVersions);
            migrationBuilder.Sql(ForgetLoggedModels);

            migrationBuilder.CreateTable(
                name: "StudioChange",
                columns: table => new
                {
                    Id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    ModelId = table.Column<long>(type: "bigint", nullable: false),
                    StudioId = table.Column<long>(type: "bigint", nullable: false),
                    Revision = table.Column<long>(type: "bigint", nullable: false),
                    Kind = table.Column<int>(type: "integer", nullable: false),
                    UserId = table.Column<long>(type: "bigint", nullable: true),
                    StartDate = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    SavedDate = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    Summary = table.Column<string>(type: "jsonb", nullable: false),
                    Content = table.Column<byte[]>(type: "bytea", nullable: false),
                    Size = table.Column<int>(type: "integer", nullable: false),
                    CreateDate = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    CreateUserId = table.Column<long>(type: "bigint", nullable: true),
                    UpdateDate = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    UpdateUserId = table.Column<long>(type: "bigint", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_StudioChange", x => x.Id);
                    table.ForeignKey(
                        name: "FK_StudioChange_Model_ModelId",
                        column: x => x.ModelId,
                        principalTable: "Model",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_StudioChange_PartStudio_StudioId",
                        column: x => x.StudioId,
                        principalTable: "PartStudio",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_StudioChange_User_UserId",
                        column: x => x.UserId,
                        principalTable: "User",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.SetNull);
                });

            migrationBuilder.CreateIndex(
                name: "IX_AiRun_ModelId",
                table: "AiRun",
                column: "ModelId");

            migrationBuilder.CreateIndex(
                name: "IX_StudioChange_ModelId_SavedDate",
                table: "StudioChange",
                columns: new[] { "ModelId", "SavedDate" });

            migrationBuilder.CreateIndex(
                name: "IX_StudioChange_SavedDate",
                table: "StudioChange",
                column: "SavedDate");

            migrationBuilder.CreateIndex(
                name: "IX_StudioChange_StudioId_Id",
                table: "StudioChange",
                columns: new[] { "StudioId", "Id" });

            migrationBuilder.CreateIndex(
                name: "IX_StudioChange_UserId",
                table: "StudioChange",
                column: "UserId");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "StudioChange");

            migrationBuilder.DropIndex(
                name: "IX_AiRun_ModelId",
                table: "AiRun");

            migrationBuilder.DropColumn(
                name: "FeatureCount",
                table: "ModelVersion");

            migrationBuilder.DropColumn(
                name: "StudioCount",
                table: "ModelVersion");
        }
    }
}
