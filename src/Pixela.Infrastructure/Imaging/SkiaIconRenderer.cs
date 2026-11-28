using Microsoft.Extensions.Logging;
using Pixela.Application.Abstractions;
using SkiaSharp;

namespace Pixela.Infrastructure.Imaging;

public sealed class SkiaIconRenderer(ILogger<SkiaIconRenderer> logger) : IIconRenderer
{
    public byte[]? SquarePng(byte[] image, int size)
    {
        try
        {
            using var source = SKBitmap.Decode(image);
            if (source is null || source.Width == 0 || source.Height == 0)
            {
                return null;
            }

            var side = Math.Min(source.Width, source.Height);
            var crop = SKRect.Create((source.Width - side) / 2f, (source.Height - side) / 2f, side, side);
            using var surface = SKSurface.Create(new SKImageInfo(size, size, SKColorType.Rgba8888, SKAlphaType.Premul));
            var canvas = surface.Canvas;
            canvas.Clear(SKColors.White);
            using var picture = SKImage.FromBitmap(source);
            canvas.DrawImage(picture, crop, SKRect.Create(0, 0, size, size), new SKSamplingOptions(SKCubicResampler.Mitchell));
            using var snapshot = surface.Snapshot();
            using var png = snapshot.Encode(SKEncodedImageFormat.Png, 100);
            return png?.ToArray();
        }
        catch (Exception e) when (e is not OutOfMemoryException)
        {
            // Sin la librería nativa o con una imagen dañada: el acceso sigue funcionando con el icono de PixelApp.
            logger.LogWarning(e, "No se pudo preparar un icono de {Size} px", size);
            return null;
        }
    }
}
