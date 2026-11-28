using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Pixela.Application.Abstractions;
using Pixela.Application.Chat;
using Pixela.Application.Common;
using Pixela.Domain.Chat;
using Pixela.Domain.Clients;

namespace Pixela.Api.Tests;

/// <summary>
/// Etiquetas de contactos (catálogo del cliente, puestas al contacto del canal, filtro de la bandeja, se van con su historial) y botones de
/// respuesta rápida libres por chatbot.
/// </summary>
[Collection(ApiTestGroup.Name)]
public class ContactTagsAndQuickRepliesTests(ApiFixture api)
{
    private sealed record World(Guid ClientId, Guid BotId, Guid AnaOld, Guid AnaLatest, Guid Other, Guid Web);

    /// <summary>Ana escribió dos veces por WhatsApp (dos conversaciones de 24 horas), otro contacto una, y hay una del chat web.</summary>
    private async Task<World> SeedAsync()
    {
        var clientId = Guid.CreateVersion7();
        var assetId = Guid.CreateVersion7();
        var botId = Guid.CreateVersion7();
        var channelId = Guid.CreateVersion7();
        var protector = api.Services.GetRequiredService<ISecretProtector>();
        var now = DateTimeOffset.UtcNow;
        var ids = new[] { Guid.CreateVersion7(), Guid.CreateVersion7(), Guid.CreateVersion7(), Guid.CreateVersion7() };
        await api.WithDbAsync(async db =>
        {
            db.Clients.Add(new Client { Id = clientId, Name = "Negocio", Slug = "g-" + clientId.ToString("N")[..20], CreatedAt = now });
            db.Assets.Add(new Asset { Id = assetId, ClientId = clientId, Name = "Sede", CreatedAt = now });
            db.Bots.Add(new Bot { Id = botId, ClientId = clientId, AssetId = assetId, PublicKey = "bt_" + Guid.NewGuid().ToString("N"), Name = "Bot", CreatedAt = now });
            db.Channels.Add(new Channel { Id = channelId, ClientId = clientId, BotId = botId, Kind = ChannelKind.WhatsApp, ExternalId = "ph" + Guid.NewGuid().ToString("N")[..10], DisplayName = "WA", AccessTokenEncrypted = protector.Protect("tok-largo-de-prueba-000"), CreatedAt = now });
            var contacts = new (Guid Id, Guid? Channel, string? Contact, DateTimeOffset At)[]
            {
                (ids[0], channelId, "573001112233", now.AddDays(-3)),
                (ids[1], channelId, "573001112233", now.AddHours(-1)),
                (ids[2], channelId, "573009998877", now.AddHours(-2)),
                (ids[3], null, null, now.AddHours(-3)),
            };
            foreach (var (id, channel, contact, at) in contacts)
            {
                db.Conversations.Add(new Conversation { Id = id, ClientId = clientId, BotId = botId, ChannelId = channel, ContactId = contact, CreatedAt = at, LastMessageAt = at, MessageCount = 1 });
                db.ChatMessages.Add(new ChatMessage { Id = Guid.CreateVersion7(), ClientId = clientId, ConversationId = id, Role = "user", Content = "Hola", CreatedAt = at });
            }

            await db.SaveChangesAsync();
            return 0;
        });
        return new World(clientId, botId, ids[0], ids[1], ids[2], ids[3]);
    }

    private async Task<T> WithAsync<TService, T>(Func<TService, Task<T>> action)
        where TService : notnull
    {
        var (scope, service) = api.Service<TService>();
        await using (scope)
        {
            return await action(service);
        }
    }

    private Task<ServiceResult<ContactTagView>> CreateTagAsync(Guid clientId, string name, string? color = null) =>
        WithAsync<ContactTagService, ServiceResult<ContactTagView>>(s => s.CreateAsync(clientId, new ContactTagRequest(name, color), CancellationToken.None));

    [Fact]
    public async Task El_catalogo_no_repite_nombres_y_pide_un_color_valido()
    {
        var w = await SeedAsync();

        var vip = await CreateTagAsync(w.ClientId, " VIP ", "#FF0000");
        Assert.True(vip.IsSuccess);
        Assert.Equal("VIP", vip.Value!.Name);
        Assert.Equal("#ff0000", vip.Value.Color);

        Assert.Equal("Ya existe una etiqueta con ese nombre.", (await CreateTagAsync(w.ClientId, "vip")).Error!.Fields!["name"]);
        Assert.True((await CreateTagAsync(w.ClientId, "Mayorista", "rojo")).Error!.Fields!.ContainsKey("color"));
        Assert.True((await CreateTagAsync(Guid.CreateVersion7(), "VIP")).Error is { Code: "not_found" });

        // Otro cliente puede tener su propia «VIP».
        var other = await SeedAsync();
        Assert.True((await CreateTagAsync(other.ClientId, "VIP")).IsSuccess);
    }

    [Fact]
    public async Task La_etiqueta_es_del_contacto_se_ve_en_todo_su_hilo_y_la_bandeja_filtra_por_ella()
    {
        var w = await SeedAsync();
        var vip = (await CreateTagAsync(w.ClientId, "VIP", "#16a34a")).Value!;
        var pending = (await CreateTagAsync(w.ClientId, "Pedido pendiente")).Value!;

        // Se pone desde una conversación antigua de Ana: vale para Ana, no para esa conversación sola.
        var set = await WithAsync<ContactTagService, ServiceResult<IReadOnlyList<ContactTagView>>>(s =>
            s.SetForConversationAsync(w.BotId, w.AnaOld, [vip.Id, pending.Id], CancellationToken.None));
        Assert.Equal(["Pedido pendiente", "VIP"], set.Value!.Select(t => t.Name));

        var list = (await WithAsync<ConversationService, ServiceResult<IReadOnlyList<ConversationSummary>>>(s => s.ListConversationsAsync(w.BotId, CancellationToken.None))).Value!;
        Assert.Equal(["Pedido pendiente", "VIP"], Assert.Single(list, c => c.Id == w.AnaLatest).Tags!.Select(t => t.Name));
        Assert.Empty(Assert.Single(list, c => c.Id == w.Other).Tags!);
        Assert.Null(Assert.Single(list, c => c.Id == w.Web).Tags); // el chat web no lleva etiquetas

        var filtered = await WithAsync<ConversationService, IReadOnlyList<ConversationSummary>>(s => s.ListInboxAsync(false, CancellationToken.None, vip.Id));
        Assert.Equal([w.AnaLatest], filtered.Select(c => c.Id));

        // Quitar una deja la otra.
        await WithAsync<ContactTagService, ServiceResult<IReadOnlyList<ContactTagView>>>(s => s.SetForConversationAsync(w.BotId, w.AnaLatest, [pending.Id], CancellationToken.None));
        Assert.Empty(await WithAsync<ConversationService, IReadOnlyList<ConversationSummary>>(s => s.ListInboxAsync(false, CancellationToken.None, vip.Id)));

        // El catálogo cuenta los contactos que la tienen.
        var catalog = await WithAsync<ContactTagService, IReadOnlyList<ContactTagCatalogItem>>(s => s.ListAsync(w.ClientId, CancellationToken.None));
        Assert.Equal(1, Assert.Single(catalog, t => t.Id == pending.Id).Contacts);
        Assert.Equal(0, Assert.Single(catalog, t => t.Id == vip.Id).Contacts);
    }

    [Fact]
    public async Task No_se_ponen_etiquetas_de_otro_cliente_ni_en_el_chat_web()
    {
        var w = await SeedAsync();
        var other = await SeedAsync();
        var foreign = (await CreateTagAsync(other.ClientId, "Ajena")).Value!;
        var own = (await CreateTagAsync(w.ClientId, "Propia")).Value!;

        var cross = await WithAsync<ContactTagService, ServiceResult<IReadOnlyList<ContactTagView>>>(s => s.SetForConversationAsync(w.BotId, w.AnaLatest, [foreign.Id], CancellationToken.None));
        Assert.Equal("validation_error", cross.Error!.Code);

        var web = await WithAsync<ContactTagService, ServiceResult<IReadOnlyList<ContactTagView>>>(s => s.SetForConversationAsync(w.BotId, w.Web, [own.Id], CancellationToken.None));
        Assert.Equal("validation_error", web.Error!.Code);
    }

    [Fact]
    public async Task Las_etiquetas_se_van_con_el_historial_del_contacto_y_con_la_etiqueta()
    {
        var w = await SeedAsync();
        var vip = (await CreateTagAsync(w.ClientId, "VIP")).Value!;
        var lost = (await CreateTagAsync(w.ClientId, "Perdido")).Value!;
        await WithAsync<ContactTagService, ServiceResult<IReadOnlyList<ContactTagView>>>(s => s.SetForConversationAsync(w.BotId, w.AnaLatest, [vip.Id], CancellationToken.None));
        await WithAsync<ContactTagService, ServiceResult<IReadOnlyList<ContactTagView>>>(s => s.SetForConversationAsync(w.BotId, w.Other, [vip.Id, lost.Id], CancellationToken.None));

        // Borrar el historial de Ana (derecho de supresión) le quita sus etiquetas; las del otro contacto siguen.
        Assert.True(await WithAsync<ConversationService, bool>(s => s.DeleteConversationAsync(w.BotId, w.AnaOld, CancellationToken.None)));
        var links = await api.WithDbAsync(db => db.ContactTagLinks.IgnoreQueryFilters().Where(l => l.ClientId == w.ClientId).Select(l => l.ContactId).ToListAsync());
        Assert.Equal(["573009998877", "573009998877"], links);

        // Borrar una etiqueta del catálogo se la quita a todos.
        Assert.True(await WithAsync<ContactTagService, bool>(s => s.DeleteAsync(w.ClientId, lost.Id, CancellationToken.None)));
        Assert.Single(await api.WithDbAsync(db => db.ContactTagLinks.IgnoreQueryFilters().Where(l => l.ClientId == w.ClientId).ToListAsync()));
    }

    [Fact]
    public async Task Los_botones_rapidos_son_libres_en_su_orden_y_se_validan()
    {
        var w = await SeedAsync();

        var saved = await WithAsync<QuickReplyService, ServiceResult<QuickRepliesView>>(s => s.SetAsync(w.BotId, new SetQuickRepliesRequest("La Sede",
        [
            new QuickReplyInput(" Horario ", "Abrimos de 8 a 18 en {establecimiento}.", false),
            new QuickReplyInput("Medios de pago", "Efectivo, tarjeta y Nequi. — {operador}", false),
            new QuickReplyInput("Cerrar", "Gracias por escribir.", true),
        ]), CancellationToken.None));
        Assert.True(saved.IsSuccess);
        Assert.Equal(["Horario", "Medios de pago", "Cerrar"], saved.Value!.Items.Select(i => i.Label));
        Assert.True(saved.Value.Items[2].EndsConversation);
        Assert.Equal("La Sede", saved.Value.BusinessName);

        var bad = await WithAsync<QuickReplyService, ServiceResult<QuickRepliesView>>(s => s.SetAsync(w.BotId, new SetQuickRepliesRequest(null,
        [
            new QuickReplyInput("", "Texto", false),
            new QuickReplyInput("Precio", "Cuesta {precio}", false),
        ]), CancellationToken.None));
        Assert.Equal(["items.0.label", "items.1.text"], bad.Error!.Fields!.Keys.Order());

        // Lo inválido no borró lo guardado; y se pueden quitar todos.
        Assert.Equal(3, (await WithAsync<QuickReplyService, ServiceResult<QuickRepliesView>>(s => s.GetAsync(w.BotId, CancellationToken.None))).Value!.Items.Count);
        var empty = await WithAsync<QuickReplyService, ServiceResult<QuickRepliesView>>(s => s.SetAsync(w.BotId, new SetQuickRepliesRequest(null, []), CancellationToken.None));
        Assert.Empty(empty.Value!.Items);

        // Un botón que ya no existe no envía nada.
        var send = await WithAsync<QuickReplyService, ServiceResult<bool>>(s => s.SendAsync(Guid.CreateVersion7(), w.BotId, w.Web, saved.Value.Items[0].Id, CancellationToken.None));
        Assert.Equal("validation_error", send.Error!.Code);
    }
}
