import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import { useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { ColorPicker } from '@/components/color-picker'
import { ConfirmDialog, EmptyState, FieldError, PageHeader, notifyError } from '@/components/common'
import { TagChip } from '@/components/contact-tags'
import { useClientOptions } from '@/components/client-scope-selector'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { ApiError, del, get, patch, post } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { getClientScope, subscribeClientScope } from '@/lib/client-scope'

interface CatalogTag {
  id: string
  name: string
  color: string
  contacts: number
}

const DESCRIPTION = 'Para clasificar a los contactos de WhatsApp, Messenger e Instagram (VIP, pedido pendiente, mayorista…). Quien atiende la Bandeja se las pone o quita, y la Bandeja filtra por ellas.'

/** Catálogo de etiquetas de contactos del cliente: el propio para su administrador; para la agencia, el del cliente elegido en el selector. */
export default function TagsPage() {
  const { isAgency } = useAuth()
  const scope = useSyncExternalStore(subscribeClientScope, getClientScope)
  const clientName = useClientOptions(isAgency && !!scope).data?.clients.find((c) => c.id === scope)?.name
  if (isAgency && !scope) {
    return (
      <>
        <PageHeader title="Etiquetas" description={DESCRIPTION} />
        <EmptyState>Elige un cliente en el selector «Estás viendo» para ver y gestionar sus etiquetas.</EmptyState>
      </>
    )
  }

  return <TagsView scope={scope ?? 'own'} title={clientName ? `Etiquetas de ${clientName}` : 'Etiquetas'} />
}

function TagsView({ scope, title }: { scope: string; title: string }) {
  const queryClient = useQueryClient()
  const list = useQuery({ queryKey: ['tags', scope], queryFn: () => get<{ tags: CatalogTag[] }>('/panel/tags/') })
  const [editing, setEditing] = useState<CatalogTag | 'new' | null>(null)
  const [removing, setRemoving] = useState<CatalogTag | null>(null)

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['tags'] })
    queryClient.invalidateQueries({ queryKey: ['bot-tags'] })
    queryClient.invalidateQueries({ queryKey: ['inbox'] })
  }
  const remove = useMutation({
    mutationFn: (t: CatalogTag) => del(`/panel/tags/${t.id}`),
    onSuccess: () => {
      setRemoving(null)
      refresh()
      toast.success('Etiqueta eliminada.')
    },
    onError: notifyError,
  })

  const tags = list.data?.tags ?? []
  return (
    <>
      <PageHeader
        title={title}
        description={DESCRIPTION}
        actions={
          <Button onClick={() => setEditing('new')}>
            <PlusIcon /> Nueva etiqueta
          </Button>
        }
      />
      {list.isLoading ? (
        <Skeleton className="h-40 w-full" />
      ) : !tags.length ? (
        <EmptyState>Todavía no hay etiquetas. Crea la primera, por ejemplo «VIP» o «Pedido pendiente».</EmptyState>
      ) : (
        <Card>
          <CardContent className="divide-y p-0">
            {tags.map((t) => (
              <div key={t.id} className="flex items-center gap-3 px-4 py-3">
                <TagChip tag={t} className="text-xs" />
                <span className="flex-1 text-sm text-muted-foreground">{t.contacts === 1 ? '1 contacto' : `${t.contacts} contactos`}</span>
                <Button variant="ghost" size="icon" aria-label={`Editar ${t.name}`} onClick={() => setEditing(t)}>
                  <PencilIcon />
                </Button>
                <Button variant="ghost" size="icon" aria-label={`Eliminar ${t.name}`} onClick={() => setRemoving(t)}>
                  <Trash2Icon />
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {editing && <TagDialog tag={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={refresh} />}

      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title="Eliminar etiqueta"
        description={
          removing?.contacts
            ? `«${removing.name}» se quita de ${removing.contacts === 1 ? '1 contacto' : `${removing.contacts} contactos`}. Los contactos y sus conversaciones no se tocan.`
            : `Se elimina «${removing?.name}». Ningún contacto la tiene.`
        }
        confirmLabel="Eliminar"
        pending={remove.isPending}
        onConfirm={() => removing && remove.mutate(removing)}
      />
    </>
  )
}

function TagDialog({ tag, onClose, onSaved }: { tag: CatalogTag | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(tag?.name ?? '')
  const [color, setColor] = useState(tag?.color ?? '#2563eb')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const save = useMutation({
    mutationFn: () => (tag ? patch(`/panel/tags/${tag.id}`, { name, color }) : post('/panel/tags/', { name, color })),
    onSuccess: () => {
      onSaved()
      onClose()
      toast.success(tag ? 'Etiqueta guardada.' : 'Etiqueta creada.')
    },
    onError: (e) => {
      if (e instanceof ApiError && e.fields) setErrors(e.fields)
      else notifyError(e)
    },
  })

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            save.mutate()
          }}
        >
          <DialogHeader>
            <DialogTitle>{tag ? 'Editar etiqueta' : 'Nueva etiqueta'}</DialogTitle>
            <DialogDescription>{tag ? 'El cambio se ve en todos los contactos que la tienen.' : 'Después, quien atiende la Bandeja se la puede poner a los contactos.'}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="tag-name">Nombre</Label>
            <Input id="tag-name" value={name} maxLength={40} autoFocus placeholder="Ej.: VIP" onChange={(e) => setName(e.target.value)} />
            <FieldError message={errors.name} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tag-color">Color</Label>
            <ColorPicker id="tag-color" value={color} onChange={setColor} label="Color de la etiqueta" />
            <FieldError message={errors.color} />
          </div>
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            Así se ve: <TagChip tag={{ name: name.trim() || 'Etiqueta', color }} className="text-xs" />
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" disabled={save.isPending || !name.trim()}>
              {save.isPending ? 'Guardando…' : 'Guardar'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
