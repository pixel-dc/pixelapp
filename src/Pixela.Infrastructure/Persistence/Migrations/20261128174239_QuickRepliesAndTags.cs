using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Pixela.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class QuickRepliesAndTags : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "contact_tags",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    ClientId = table.Column<Guid>(type: "uuid", nullable: false),
                    Name = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: false),
                    Color = table.Column<string>(type: "character varying(7)", maxLength: 7, nullable: false),
                    CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_contact_tags", x => x.Id);
                    table.ForeignKey(
                        name: "FK_contact_tags_clients_ClientId",
                        column: x => x.ClientId,
                        principalTable: "clients",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "quick_replies",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    ClientId = table.Column<Guid>(type: "uuid", nullable: false),
                    BotId = table.Column<Guid>(type: "uuid", nullable: false),
                    Label = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: false),
                    Text = table.Column<string>(type: "character varying(600)", maxLength: 600, nullable: false),
                    EndsConversation = table.Column<bool>(type: "boolean", nullable: false),
                    Position = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_quick_replies", x => x.Id);
                    table.ForeignKey(
                        name: "FK_quick_replies_bots_BotId",
                        column: x => x.BotId,
                        principalTable: "bots",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "contact_tag_links",
                columns: table => new
                {
                    TagId = table.Column<Guid>(type: "uuid", nullable: false),
                    ChannelId = table.Column<Guid>(type: "uuid", nullable: false),
                    ContactId = table.Column<string>(type: "character varying(160)", maxLength: 160, nullable: false),
                    ClientId = table.Column<Guid>(type: "uuid", nullable: false),
                    CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_contact_tag_links", x => new { x.TagId, x.ChannelId, x.ContactId });
                    table.ForeignKey(
                        name: "FK_contact_tag_links_channels_ChannelId",
                        column: x => x.ChannelId,
                        principalTable: "channels",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_contact_tag_links_contact_tags_TagId",
                        column: x => x.TagId,
                        principalTable: "contact_tags",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_contact_tag_links_ChannelId_ContactId",
                table: "contact_tag_links",
                columns: new[] { "ChannelId", "ContactId" });

            migrationBuilder.CreateIndex(
                name: "IX_contact_tags_ClientId_Name",
                table: "contact_tags",
                columns: new[] { "ClientId", "Name" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_quick_replies_BotId_Position",
                table: "quick_replies",
                columns: new[] { "BotId", "Position" });

            // Las tres respuestas fijas de cada chatbot pasan a ser sus primeros botones (con el texto por defecto si no tenía uno propio).
            migrationBuilder.Sql("""
                INSERT INTO quick_replies ("Id", "ClientId", "BotId", "Label", "Text", "EndsConversation", "Position")
                SELECT gen_random_uuid(), b."ClientId", b."Id", q.label, COALESCE(NULLIF(btrim(q.text), ''), q.fallback), q.ends, q.pos
                FROM bots b
                CROSS JOIN LATERAL (VALUES
                    ('Saludo', b."QuickGreeting", 'Hola, soy {operador} de {establecimiento}. ¿En qué te puedo ayudar?', false, 0),
                    ('Despedida', b."QuickFarewell", 'Gracias por escribirnos a {establecimiento}. Que tengas un excelente día. — {operador}', false, 1),
                    ('Finalizar', b."QuickClosing", 'Damos por finalizada esta conversación. Si necesitas algo más, escríbenos de nuevo. — {establecimiento}', true, 2)
                ) AS q(label, text, fallback, ends, pos);
                """);

            migrationBuilder.DropColumn(
                name: "QuickClosing",
                table: "bots");

            migrationBuilder.DropColumn(
                name: "QuickFarewell",
                table: "bots");

            migrationBuilder.DropColumn(
                name: "QuickGreeting",
                table: "bots");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "contact_tag_links");

            migrationBuilder.DropTable(
                name: "quick_replies");

            migrationBuilder.DropTable(
                name: "contact_tags");

            migrationBuilder.AddColumn<string>(
                name: "QuickClosing",
                table: "bots",
                type: "character varying(600)",
                maxLength: 600,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "QuickFarewell",
                table: "bots",
                type: "character varying(600)",
                maxLength: 600,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "QuickGreeting",
                table: "bots",
                type: "character varying(600)",
                maxLength: 600,
                nullable: true);
        }
    }
}
