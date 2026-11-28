namespace Pixela.Application.Abstractions;

/// <summary>Convierte una imagen (PNG, JPEG o WebP) en un icono PNG cuadrado del tamaño pedido, como lo piden iPhone, Android y WhatsApp.</summary>
public interface IIconRenderer
{
    /// <summary>
    /// Recorta al centro, reduce o amplía a <paramref name="size"/> píxeles y pone fondo blanco detrás de lo transparente (iPhone lo rellena
    /// de negro). Null si la imagen no se puede leer.
    /// </summary>
    byte[]? SquarePng(byte[] image, int size);
}
