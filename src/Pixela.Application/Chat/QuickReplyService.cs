using System.Text.RegularExpressions;
using Pixela.Application.Abstractions;
using Pixela.Application.Common;
using Pixela.Domain.Chat;
using Microsoft.EntityFrameworkCore;

namespace Pixela.Application.Chat;

public sealed record QuickReplyItem(Guid Id, string Label, string Text, bool EndsConversation);

public sealed record QuickRepliesView(string? BusinessName, IReadOnlyList<QuickReplyItem> Items);

public sealed record QuickReplyInput(string? Label, string? Text, bool EndsConversation);

/// <summary>La lista completa de botones, en el orden en que se muestran: reemplaza la anterior.</summary>
public sealed record SetQuickRepliesRequest(string? BusinessName, IReadOnlyList<QuickReplyInput>? Items);

public sealed record QuickReplyRequest(Guid? Id);

/// <summary>
/// Botones de respuesta rápida de quien atiende una conversación. Cada chatbot tiene los suyos (un grupo con restaurantes y supermercados tiene un
/// guion distinto en cada uno) y los define su administrador: nombre del botón, texto y si al enviarlo la conversación vuelve al chatbot. El texto
/// lleva {operador} (quien atiende) y {establecimiento} (el nombre del negocio de ese chatbot).
/// </summary>
public sealed partial class QuickReplyService(IAppDbContext db, ConversationService conversations)
{
    public const int MaxTextLength = 600;
    public const int MaxLabelLength = 40;
    public const int MaxNameLength = 100;
    public const int MaxItems = 20;

    /// <summary>Con lo que arranca un chatbot nuevo; el administrador los cambia, quita o agrega.</summary>
    public static readonly IReadOnlyList<QuickReplyInput> Defaults =
    [
        new("Saludo", "Hola, soy {operador} de {establecimiento}. ¿En qué te puedo ayudar?", false),
        new("Despedida", "Gracias por escribirnos a {establecimiento}. Que tengas un excelente día. — {operador}", false),
        new("Finalizar", "Damos por finalizada esta conversación. Si necesitas algo más, escríbenos de nuevo. — {establecimiento}", true),
    ];

    private static readonly string[] Placeholders = ["operador", "establecimiento"];

    [GeneratedRegex(@"\{([^{}]*)\}")]
    private static partial Regex Token();

    /// <summary>Los botones por defecto de un chatbot recién creado.</summary>
    public static IEnumerable<QuickReply> DefaultsFor(Bot bot) =>
        Defaults.Select((d, i) => new QuickReply { Id = Guid.CreateVersion7(), ClientId = bot.ClientId, BotId = bot.Id, Label = d.Label!, Text = d.Text!, EndsConversation = d.EndsConversation, Position = i });

    public async Task<ServiceResult<QuickRepliesView>> GetAsync(Guid botId, CancellationToken ct)
    {
        var bot = await db.Bots.AsNoTracking().FirstOrDefaultAsync(b => b.Id == botId, ct);
        if (bot is null)
        {
            return ServiceResult<QuickRepliesView>.Fail("not_found", "Chatbot no encontrado.");
        }

        var items = await db.QuickReplies.AsNoTracking().Where(q => q.BotId == botId).OrderBy(q => q.Position)
            .Select(q => new QuickReplyItem(q.Id, q.Label, q.Text, q.EndsConversation)).ToListAsync(ct);
        return ServiceResult<QuickRepliesView>.Ok(new QuickRepliesView(bot.BusinessName, items));
    }

    public async Task<ServiceResult<QuickRepliesView>> SetAsync(Guid botId, SetQuickRepliesRequest request, CancellationToken ct)
    {
        var bot = await db.Bots.FirstOrDefaultAsync(b => b.Id == botId, ct);
        if (bot is null)
        {
            return ServiceResult<QuickRepliesView>.Fail("not_found", "Chatbot no encontrado.");
        }

        var errors = new Dictionary<string, string>();
        var name = Clean(request.BusinessName);
        if (name is { Length: > MaxNameLength })
        {
            errors["business_name"] = $"Máximo {MaxNameLength} caracteres.";
        }

        var inputs = request.Items ?? [];
        if (inputs.Count > MaxItems)
        {
            errors["items"] = $"Máximo {MaxItems} botones.";
        }

        var items = new List<QuickReply>();
        for (var i = 0; i < inputs.Count && i < MaxItems; i++)
        {
            var label = Clean(inputs[i].Label);
            var text = Clean(inputs[i].Text);
            if (label is null)
            {
                errors[$"items.{i}.label"] = "Escribe el nombre del botón.";
            }
            else if (label.Length > MaxLabelLength)
            {
                errors[$"items.{i}.label"] = $"Máximo {MaxLabelLength} caracteres.";
            }

            if (CheckText(text) is { } problem)
            {
                errors[$"items.{i}.text"] = problem;
            }

            items.Add(new QuickReply { Id = Guid.CreateVersion7(), ClientId = bot.ClientId, BotId = bot.Id, Label = label ?? "", Text = text ?? "", EndsConversation = inputs[i].EndsConversation, Position = i });
        }

        if (errors.Count > 0)
        {
            return ServiceResult<QuickRepliesView>.Fail("validation_error", "Revisa los botones.", errors);
        }

        bot.BusinessName = name;
        db.QuickReplies.RemoveRange(await db.QuickReplies.Where(q => q.BotId == botId).ToListAsync(ct));
        db.QuickReplies.AddRange(items);
        await db.SaveChangesAsync(ct);
        return await GetAsync(botId, ct);
    }

    /// <summary>
    /// Envía un botón: arma el texto con el nombre de quien atiende y del establecimiento. Si el botón finaliza, además devuelve la conversación al chatbot.
    /// </summary>
    public async Task<ServiceResult<bool>> SendAsync(Guid actorUserId, Guid botId, Guid conversationId, Guid? quickReplyId, CancellationToken ct)
    {
        var bot = await db.Bots.AsNoTracking().FirstOrDefaultAsync(b => b.Id == botId, ct);
        if (bot is null)
        {
            return ServiceResult<bool>.Fail("not_found", "Chatbot no encontrado.");
        }

        var item = quickReplyId is { } id ? await db.QuickReplies.AsNoTracking().FirstOrDefaultAsync(q => q.Id == id && q.BotId == botId, ct) : null;
        if (item is null)
        {
            return ServiceResult<bool>.Fail("validation_error", "Ese botón ya no existe. Recarga la página.");
        }

        var user = await db.Users.IgnoreQueryFilters().AsNoTracking().Where(u => u.Id == actorUserId).Select(u => new { u.DisplayName, u.Email }).FirstOrDefaultAsync(ct);
        var operatorName = !string.IsNullOrWhiteSpace(user?.DisplayName) ? user!.DisplayName!.Trim() : user?.Email.Split('@')[0] ?? "el equipo";
        var clientName = await db.Clients.IgnoreQueryFilters().AsNoTracking().Where(c => c.Id == bot.ClientId).Select(c => c.Name).FirstOrDefaultAsync(ct);
        var establishment = !string.IsNullOrWhiteSpace(bot.BusinessName) ? bot.BusinessName.Trim() : clientName ?? bot.Name;

        var sent = await conversations.ReplyAsync(botId, conversationId, new AgentReplyRequest(Render(item.Text, operatorName, establishment)), ct);
        return !sent.IsSuccess || !item.EndsConversation ? sent : await conversations.ReleaseAsync(botId, conversationId, ct);
    }

    public static string Render(string template, string operatorName, string establishment) =>
        template.Replace("{operador}", operatorName, StringComparison.Ordinal).Replace("{establecimiento}", establishment, StringComparison.Ordinal);

    private static string? Clean(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    private static string? CheckText(string? text)
    {
        if (text is null)
        {
            return "Escribe el texto que se envía.";
        }

        if (text.Length > MaxTextLength)
        {
            return $"Máximo {MaxTextLength} caracteres.";
        }

        return Token().Matches(text).Select(m => m.Groups[1].Value).FirstOrDefault(t => !Placeholders.Contains(t)) is { } unknown
            ? $"«{{{unknown}}}» no existe. Usa {{operador}} y {{establecimiento}}."
            : null;
    }
}
