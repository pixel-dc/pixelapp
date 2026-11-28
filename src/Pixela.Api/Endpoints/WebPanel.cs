using System.Net;
using Microsoft.Extensions.FileProviders;
using Pixela.Application.Clients;

namespace Pixela.Api.Endpoints;

/// <summary>
/// La API también sirve el panel web (la carpeta <c>wwwroot</c> con el build de Vite). Así en el servidor hay un solo proceso detrás del
/// proxy y Caddy solo pone el HTTPS. Las rutas del panel (<c>/clientes</c>, <c>/chatbots/…</c>) devuelven <c>index.html</c>;
/// las de la API nunca: una ruta de API que no existe sigue siendo un 404.
/// </summary>
public static class WebPanel
{
    private static readonly string[] ApiPrefixes = ["/panel", "/chat", "/meta", "/widget", "/health", "/tls"];

    /// <summary>Carpeta del build del panel; null si no existe (en desarrollo el panel lo sirve Vite).</summary>
    public static string? Root(WebApplication app)
    {
        var root = app.Configuration["Web:Root"] is { Length: > 0 } configured ? configured : Path.Combine(AppContext.BaseDirectory, "wwwroot");
        return Directory.Exists(root) ? root : null;
    }

    public static void UseWebPanel(this WebApplication app)
    {
        if (Root(app) is not { } root)
        {
            return; // en desarrollo el panel lo sirve Vite
        }

        var files = new PhysicalFileProvider(root);
        app.UseStaticFiles(new StaticFileOptions
        {
            FileProvider = files,
            // Los archivos de /assets llevan una huella en el nombre: se pueden cachear un año. index.html nunca.
            OnPrepareResponse = ctx =>
                ctx.Context.Response.Headers.CacheControl = ctx.Context.Request.Path.StartsWithSegments("/assets") ? "public, max-age=31536000, immutable" : "no-cache",
        });

        var index = files.GetFileInfo("index.html");
        string? html = null;
        app.MapFallback(async context =>
        {
            var path = context.Request.Path;
            if (!HttpMethods.IsGet(context.Request.Method) || ApiPrefixes.Any(p => path.StartsWithSegments(p, StringComparison.OrdinalIgnoreCase)) || !index.Exists)
            {
                context.Response.StatusCode = StatusCodes.Status404NotFound;
                return;
            }

            context.Response.ContentType = "text/html; charset=utf-8";
            context.Response.Headers.CacheControl = "no-cache";
            // Cada acceso lleva su nombre (iPhone lo toma del título y de apple-mobile-web-app-title) y la dirección completa de su icono,
            // que es lo que muestran WhatsApp y las demás apps al compartir el enlace.
            var site = context.RequestServices.GetRequiredService<ClientHost>().Current;
            html ??= await File.ReadAllTextAsync(index.PhysicalPath!, context.RequestAborted);
            await context.Response.WriteAsync(Brand(html, site?.Name, Origin(context.Request), site?.IconVersion ?? ClientAppEndpoints.DefaultIconVersion), context.RequestAborted);
        });
    }

    /// <summary>
    /// Dirección pública del acceso. Detrás del proxy la petición llega por http, pero afuera siempre es https; solo en el propio equipo
    /// (desarrollo) se respeta el esquema real.
    /// </summary>
    public static string Origin(HttpRequest request)
    {
        var host = request.Host.Host;
        var local = host is "localhost" or "127.0.0.1" or "::1" || host.EndsWith(".localhost", StringComparison.OrdinalIgnoreCase);
        return $"{(local ? request.Scheme : "https")}://{request.Host.Value}";
    }

    /// <summary>
    /// El index.html del acceso: con el nombre del cliente (null = el panel general) como título de la página, de la app instalada y de la
    /// vista previa, y la dirección completa del icono para la vista previa (las apps que la muestran no aceptan rutas relativas).
    /// </summary>
    public static string Brand(string html, string? name, string origin, string iconVersion)
    {
        if (name is not null)
        {
            var safe = WebUtility.HtmlEncode(name);
            var start = html.IndexOf("<title>", StringComparison.Ordinal);
            var end = html.IndexOf("</title>", StringComparison.Ordinal);
            if (start >= 0 && end > start)
            {
                html = html[..(start + 7)] + safe + html[end..];
            }

            html = html.Replace("content=\"PixelApp\"", $"content=\"{safe}\"", StringComparison.Ordinal);
        }

        var image = WebUtility.HtmlEncode($"{origin}/app-icon.png?v={Uri.EscapeDataString(iconVersion)}");
        return html.Replace("content=\"/app-icon.png\"", $"content=\"{image}\"", StringComparison.Ordinal);
    }
}
