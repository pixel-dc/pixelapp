using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using Pixela.Application.Abstractions;
using Pixela.Application.Common;
using Pixela.Domain.Chat;

namespace Pixela.Application.Chat;

public sealed record ContactTagView(Guid Id, string Name, string Color);

/// <param name="Contacts">Cuántos contactos la llevan (solo en el catálogo).</param>
public sealed record ContactTagCatalogItem(Guid Id, string Name, string Color, int Contacts);

public sealed record ContactTagRequest(string? Name, string? Color);

public sealed record SetContactTagsRequest(IReadOnlyList<Guid>? TagIds);

/// <summary>
/// Etiquetas de contactos. Cada cliente tiene su catálogo (lo arma su administrador o la agencia) y quien atiende la bandeja se las pone o quita a
/// los contactos de los canales (WhatsApp, Messenger, Instagram). El chat web no lleva etiquetas: su visitante es anónimo y cambia en cada visita.
/// </summary>
public sealed partial class ContactTagService(IAppDbContext db, TimeProvider clock)
{
    public const int MaxNameLength = 40;
    public const int MaxTags = 50;
    public const string DefaultColor = "#64748b";

    [GeneratedRegex("^#[0-9a-fA-F]{6}$")]
    private static partial Regex Hex();

    public async Task<IReadOnlyList<ContactTagCatalogItem>> ListAsync(Guid clientId, CancellationToken ct)
    {
        var tags = await db.ContactTags.AsNoTracking().Where(t => t.ClientId == clientId).OrderBy(t => t.Name).ToListAsync(ct);
        var ids = tags.Select(t => t.Id).ToList();
        var counts = await db.ContactTagLinks.AsNoTracking().Where(l => ids.Contains(l.TagId)).GroupBy(l => l.TagId)
            .Select(g => new { g.Key, Count = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.Count, ct);
        return tags.Select(t => new ContactTagCatalogItem(t.Id, t.Name, t.Color, counts.GetValueOrDefault(t.Id))).ToList();
    }

    public async Task<ServiceResult<ContactTagView>> CreateAsync(Guid clientId, ContactTagRequest request, CancellationToken ct)
    {
        if (!await db.Clients.AnyAsync(c => c.Id == clientId, ct))
        {
            return ServiceResult<ContactTagView>.Fail("not_found", "Cliente no encontrado.");
        }

        if (await db.ContactTags.CountAsync(t => t.ClientId == clientId, ct) >= MaxTags)
        {
            return ServiceResult<ContactTagView>.Fail("validation_error", $"Máximo {MaxTags} etiquetas por cliente.");
        }

        var tag = new ContactTag { Id = Guid.CreateVersion7(), ClientId = clientId, Name = "", Color = DefaultColor, CreatedAt = clock.GetUtcNow() };
        if (await ApplyAsync(tag, request, ct) is { } error)
        {
            return error;
        }

        db.ContactTags.Add(tag);
        await db.SaveChangesAsync(ct);
        return ServiceResult<ContactTagView>.Ok(new ContactTagView(tag.Id, tag.Name, tag.Color));
    }

    public async Task<ServiceResult<ContactTagView>> UpdateAsync(Guid clientId, Guid tagId, ContactTagRequest request, CancellationToken ct)
    {
        var tag = await db.ContactTags.FirstOrDefaultAsync(t => t.Id == tagId && t.ClientId == clientId, ct);
        if (tag is null)
        {
            return ServiceResult<ContactTagView>.Fail("not_found", "Etiqueta no encontrada.");
        }

        if (await ApplyAsync(tag, request, ct) is { } error)
        {
            return error;
        }

        await db.SaveChangesAsync(ct);
        return ServiceResult<ContactTagView>.Ok(new ContactTagView(tag.Id, tag.Name, tag.Color));
    }

    /// <summary>Borra la etiqueta del catálogo y se la quita a todos los contactos que la tenían.</summary>
    public async Task<bool> DeleteAsync(Guid clientId, Guid tagId, CancellationToken ct)
    {
        var tag = await db.ContactTags.FirstOrDefaultAsync(t => t.Id == tagId && t.ClientId == clientId, ct);
        if (tag is null)
        {
            return false;
        }

        db.ContactTagLinks.RemoveRange(await db.ContactTagLinks.Where(l => l.TagId == tagId).ToListAsync(ct));
        db.ContactTags.Remove(tag);
        await db.SaveChangesAsync(ct);
        return true;
    }

    /// <summary>Las etiquetas que la petición puede ver (las de su cliente; la agencia sin cliente elegido, las de todos): para filtrar la bandeja.</summary>
    public async Task<IReadOnlyList<ContactTagView>> ListVisibleAsync(CancellationToken ct) =>
        await db.ContactTags.AsNoTracking().OrderBy(t => t.Name).Select(t => new ContactTagView(t.Id, t.Name, t.Color)).Take(200).ToListAsync(ct);

    /// <summary>El catálogo del cliente dueño del chatbot: lo que quien atiende puede ponerle a un contacto.</summary>
    public async Task<ServiceResult<IReadOnlyList<ContactTagView>>> ListForBotAsync(Guid botId, CancellationToken ct)
    {
        var clientId = await db.Bots.AsNoTracking().Where(b => b.Id == botId).Select(b => (Guid?)b.ClientId).FirstOrDefaultAsync(ct);
        if (clientId is null)
        {
            return ServiceResult<IReadOnlyList<ContactTagView>>.Fail("not_found", "Chatbot no encontrado.");
        }

        var tags = await db.ContactTags.AsNoTracking().Where(t => t.ClientId == clientId).OrderBy(t => t.Name)
            .Select(t => new ContactTagView(t.Id, t.Name, t.Color)).ToListAsync(ct);
        return ServiceResult<IReadOnlyList<ContactTagView>>.Ok(tags);
    }

    /// <summary>Deja al contacto de la conversación exactamente con estas etiquetas (las del catálogo de su cliente).</summary>
    public async Task<ServiceResult<IReadOnlyList<ContactTagView>>> SetForConversationAsync(Guid botId, Guid conversationId, IReadOnlyList<Guid>? tagIds, CancellationToken ct)
    {
        var conversation = await db.Conversations.AsNoTracking().FirstOrDefaultAsync(c => c.Id == conversationId && c.BotId == botId, ct);
        if (conversation is null)
        {
            return ServiceResult<IReadOnlyList<ContactTagView>>.Fail("not_found", "Conversación no encontrada.");
        }

        if (conversation is not { ChannelId: { } channelId, ContactId: { } contactId })
        {
            return ServiceResult<IReadOnlyList<ContactTagView>>.Fail("validation_error", "Las conversaciones del chat web no llevan etiquetas.");
        }

        var wanted = (tagIds ?? []).Distinct().ToList();
        var tags = await db.ContactTags.AsNoTracking().Where(t => t.ClientId == conversation.ClientId && wanted.Contains(t.Id)).ToListAsync(ct);
        if (tags.Count != wanted.Count)
        {
            return ServiceResult<IReadOnlyList<ContactTagView>>.Fail("validation_error", "Alguna etiqueta ya no existe. Recarga la página.");
        }

        var current = await db.ContactTagLinks.Where(l => l.ChannelId == channelId && l.ContactId == contactId).ToListAsync(ct);
        db.ContactTagLinks.RemoveRange(current.Where(l => !wanted.Contains(l.TagId)));
        var now = clock.GetUtcNow();
        db.ContactTagLinks.AddRange(wanted.Where(id => current.All(l => l.TagId != id))
            .Select(id => new ContactTagLink { ClientId = conversation.ClientId, TagId = id, ChannelId = channelId, ContactId = contactId, CreatedAt = now }));
        await db.SaveChangesAsync(ct);
        return ServiceResult<IReadOnlyList<ContactTagView>>.Ok(tags.OrderBy(t => t.Name).Select(t => new ContactTagView(t.Id, t.Name, t.Color)).ToList());
    }

    private async Task<ServiceResult<ContactTagView>?> ApplyAsync(ContactTag tag, ContactTagRequest request, CancellationToken ct)
    {
        var errors = new Dictionary<string, string>();
        var name = request.Name?.Trim();
        if (string.IsNullOrEmpty(name))
        {
            errors["name"] = "Escribe el nombre de la etiqueta.";
        }
        else if (name.Length > MaxNameLength)
        {
            errors["name"] = $"Máximo {MaxNameLength} caracteres.";
        }
        else
        {
            // Son pocas por cliente: se comparan en memoria, sin distinguir mayúsculas.
            var others = await db.ContactTags.AsNoTracking().Where(t => t.ClientId == tag.ClientId && t.Id != tag.Id).Select(t => t.Name).ToListAsync(ct);
            if (others.Any(o => string.Equals(o, name, StringComparison.OrdinalIgnoreCase)))
            {
                errors["name"] = "Ya existe una etiqueta con ese nombre.";
            }
        }

        var color = string.IsNullOrWhiteSpace(request.Color) ? tag.Color : request.Color.Trim().ToLowerInvariant();
        if (!Hex().IsMatch(color))
        {
            errors["color"] = "Elige un color válido (#rrggbb).";
        }

        if (errors.Count > 0)
        {
            return ServiceResult<ContactTagView>.Fail("validation_error", "Revisa la etiqueta.", errors);
        }

        tag.Name = name!;
        tag.Color = color;
        return null;
    }
}
