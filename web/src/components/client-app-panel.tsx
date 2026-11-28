import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CopyIcon, Trash2Icon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { notifyError } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api, del } from '@/lib/api'
import { clientAppUrl, useBranding } from '@/lib/branding'
import { appIconPng } from '@/lib/image'
import type { Client } from '@/lib/types'

/**
 * La app del cliente (solo la agencia): el enlace de su acceso propio, que se instala en el teléfono con su nombre y su icono, y donde solo
 * entran sus usuarios y reciben solo sus notificaciones.
 */
export function ClientAppPanel({ client }: { client: Client }) {
  const branding = useBranding()
  const queryClient = useQueryClient()
  const url = clientAppUrl(branding, client.slug)
  const fileInput = useRef<HTMLInputElement>(null)
  const [background, setBackground] = useState('#ffffff')
  // El logo elegido y cómo quedaría con el fondo actual: no se guarda hasta tocar «Guardar icono».
  const [logo, setLogo] = useState<File | null>(null)
  const [draft, setDraft] = useState<{ file: File; url: string } | null>(null)
  const version = client.app_icon_version ?? null

  useEffect(() => {
    if (!logo) return
    let alive = true
    appIconPng(logo, background)
      .then((file) => {
        if (!alive) return
        // La vista previa anterior se suelta solo cuando ya está la nueva, para que la imagen no parpadee.
        const url = URL.createObjectURL(file)
        setDraft((previous) => {
          if (previous) URL.revokeObjectURL(previous.url)
          return { file, url }
        })
      })
      .catch((e) => {
        if (!alive) return
        notifyError(e)
        setLogo(null)
      })
    return () => {
      alive = false
    }
  }, [logo, background])

  const discard = () => {
    setLogo(null)
    setDraft((previous) => {
      if (previous) URL.revokeObjectURL(previous.url)
      return null
    })
  }

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['client', client.id] })
  const upload = useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData()
      form.append('file', file)
      return api('PUT', `/panel/clients/${client.id}/app-icon`, form)
    },
    onSuccess: () => {
      discard()
      refresh()
      toast.success('Icono de la app guardado.')
    },
    onError: notifyError,
  })
  const remove = useMutation({
    mutationFn: () => del(`/panel/clients/${client.id}/app-icon`),
    onSuccess: () => {
      refresh()
      toast.success('Icono quitado: su app usa el de su chatbot o el de PixelApp.')
    },
    onError: notifyError,
  })

  const copy = async () => {
    if (!url) return
    try {
      await navigator.clipboard.writeText(url)
      toast.success('Enlace copiado.')
    } catch {
      toast.error('No se pudo copiar. Selecciónalo y cópialo a mano.')
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Enlace de su app</CardTitle>
          <CardDescription>
            Compártelo con {client.name}. Desde ahí entra su equipo, instala la app en el teléfono con su nombre y su icono, y recibe solo las
            notificaciones de sus chatbots.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {url ? (
            <div className="flex gap-2">
              <Input readOnly value={url} aria-label="Enlace de la app del cliente" onFocus={(e) => e.currentTarget.select()} />
              <Button variant="outline" onClick={copy}>
                <CopyIcon /> Copiar
              </Button>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Falta configurar el dominio de los accesos por cliente en el servidor (ClientApps:Domain).</p>
          )}
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            <li>
              <span className="font-medium text-foreground">iPhone:</span> abrir el enlace en Safari → Compartir → «Añadir a pantalla de inicio». Las
              notificaciones se activan desde la app ya instalada (iOS 16.4 o superior).
            </li>
            <li>
              <span className="font-medium text-foreground">Android:</span> abrir el enlace en Chrome → menú ⋮ → «Instalar app» o «Añadir a pantalla de
              inicio».
            </li>
            <li>Después de entrar, en la bandeja o en «Mi cuenta» se toca «Activar notificaciones».</li>
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Icono de la app</CardTitle>
          <CardDescription>
            Lo que se ve en la pantalla de inicio del teléfono, en las notificaciones, en la pestaña del navegador y al compartir el enlace por
            WhatsApp. Elige el logo del cliente, ajusta el color de fondo mirando cómo queda y guárdalo. Si ya instalaron la app, el icono nuevo se
            ve al volver a instalarla.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-4">
          <span className="grid size-24 shrink-0 place-items-center overflow-hidden rounded-2xl border bg-muted shadow-sm">
            {/* Mientras se edita, cómo quedaría; si no, el que usa su app ahora: el propio, el de su chatbot o el de PixelApp. */}
            <img
              src={draft?.url ?? `/panel/clients/${client.id}/app-icon/preview?v=${version ?? 'auto'}`}
              alt={draft ? 'Vista previa del icono nuevo' : `Icono de la app de ${client.name}`}
              className="size-full object-cover"
            />
          </span>
          {logo ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <Label htmlFor="app-icon-bg" className="text-sm">
                  Color de fondo
                </Label>
                <input
                  id="app-icon-bg"
                  type="color"
                  value={background}
                  onChange={(e) => setBackground(e.target.value)}
                  className="h-8 w-12 cursor-pointer rounded border bg-transparent"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => draft && upload.mutate(draft.file)} disabled={!draft || upload.isPending}>
                  {upload.isPending ? 'Guardando…' : 'Guardar icono'}
                </Button>
                <Button variant="ghost" onClick={discard} disabled={upload.isPending}>
                  Cancelar
                </Button>
              </div>
              <p className="max-w-xs text-xs text-muted-foreground">Así se verá. Cambia el color hasta que te guste y guárdalo.</p>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => fileInput.current?.click()}>{version ? 'Cambiar icono' : 'Subir icono'}</Button>
                {version && (
                  <Button variant="ghost" onClick={() => remove.mutate()} disabled={remove.isPending}>
                    <Trash2Icon /> Quitar
                  </Button>
                )}
              </div>
              {!version && (
                <p className="max-w-xs text-xs text-muted-foreground">
                  Sin icono propio, su app usa el de su chatbot; si el chatbot tampoco tiene, el de PixelApp.
                </p>
              )}
            </div>
          )}
          <input
            ref={fileInput}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) setLogo(file)
            }}
          />
        </CardContent>
      </Card>
    </div>
  )
}
