import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { EmptyState, FieldError, notifyError } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { ApiError, get, put } from '@/lib/api'
import type { QuickReply } from '@/lib/types'

export const MAX_QUICK_REPLIES = 20

/** Así se ve un texto con los datos de ejemplo. */
const preview = (text: string, establishment: string) => text.split('{operador}').join('Camila').split('{establecimiento}').join(establishment || 'tu establecimiento')

/** Un botón mientras se edita: `key` solo sirve para que React no confunda filas al moverlas. */
type Draft = Omit<QuickReply, 'id'> & { key: string }

let seq = 0
const draftOf = (q: Omit<QuickReply, 'id'>): Draft => ({ key: `d${++seq}`, label: q.label, text: q.text, ends_conversation: q.ends_conversation })

/**
 * Botones de respuesta rápida del chatbot: quien atiende la Bandeja los toca y se envía el texto. Cada chatbot tiene los suyos (un mismo cliente
 * puede tener un restaurante y un supermercado, y no se hablan igual); el administrador decide cuántos, cómo se llaman, qué dicen y en qué orden.
 */
export function QuickRepliesPanel({ botId }: { botId: string }) {
  const queryClient = useQueryClient()
  const q = useQuery({
    queryKey: ['bot-quick-replies', botId],
    queryFn: () => get<{ quick_replies: { business_name: string | null; items: QuickReply[] } }>(`/panel/bots/${botId}/quick-replies`),
  })
  const [name, setName] = useState('')
  const [items, setItems] = useState<Draft[]>([])
  const [errors, setErrors] = useState<Record<string, string>>({})

  useEffect(() => {
    if (!q.data) return
    setName(q.data.quick_replies.business_name ?? '')
    setItems(q.data.quick_replies.items.map(draftOf))
  }, [q.data])

  const save = useMutation({
    mutationFn: () =>
      put(`/panel/bots/${botId}/quick-replies`, {
        business_name: name,
        items: items.map(({ label, text, ends_conversation }) => ({ label, text, ends_conversation })),
      }),
    onSuccess: () => {
      setErrors({})
      queryClient.invalidateQueries({ queryKey: ['bot-quick-replies', botId] })
      toast.success('Botones guardados.')
    },
    onError: (e) => {
      if (e instanceof ApiError && e.fields) setErrors(e.fields)
      else notifyError(e)
    },
  })

  if (q.isLoading || !q.data) return <Skeleton className="h-64 w-full" />

  const change = (i: number, patch: Partial<Draft>) => setItems((all) => all.map((it, j) => (j === i ? { ...it, ...patch } : it)))
  const move = (i: number, by: number) =>
    setItems((all) => {
      const next = [...all]
      const [it] = next.splice(i, 1)
      next.splice(i + by, 0, it)
      return next
    })

  return (
    <form
      className="max-w-2xl space-y-5"
      onSubmit={(e) => {
        e.preventDefault()
        save.mutate()
      }}
    >
      <p className="text-sm text-muted-foreground">
        Quien atiende la Bandeja los toca y se envía el texto. Crea los que necesites, con el nombre que verá en el botón. En el texto puedes escribir{' '}
        <code>{'{operador}'}</code> (el nombre de quien atiende) y <code>{'{establecimiento}'}</code> (el nombre de abajo).
      </p>
      <div className="space-y-1.5">
        <Label htmlFor="qr-name">Nombre del establecimiento</Label>
        <Input id="qr-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} placeholder="Cómo se llama el negocio en este chatbot (si lo dejas vacío, el de la cuenta)" />
        <FieldError message={errors.business_name} />
      </div>

      {items.length === 0 && <EmptyState>Este chatbot no tiene botones. Agrega el primero.</EmptyState>}
      {items.map((it, i) => (
        <Card key={it.key}>
          <CardContent className="space-y-3 pt-6">
            <div className="flex items-end gap-2">
              <div className="flex-1 space-y-1.5">
                <Label htmlFor={`qr-label-${it.key}`}>Nombre del botón</Label>
                <Input id={`qr-label-${it.key}`} value={it.label} maxLength={40} placeholder="Ej.: Horario, Medios de pago, Saludo" onChange={(e) => change(i, { label: e.target.value })} />
              </div>
              <Button type="button" variant="ghost" size="icon" aria-label="Subir" disabled={i === 0} onClick={() => move(i, -1)}>
                <ArrowUpIcon />
              </Button>
              <Button type="button" variant="ghost" size="icon" aria-label="Bajar" disabled={i === items.length - 1} onClick={() => move(i, 1)}>
                <ArrowDownIcon />
              </Button>
              <Button type="button" variant="ghost" size="icon" aria-label={`Quitar ${it.label || 'botón'}`} onClick={() => setItems((all) => all.filter((_, j) => j !== i))}>
                <Trash2Icon />
              </Button>
            </div>
            <FieldError message={errors[`items.${i}.label`]} />
            <div className="space-y-1.5">
              <Label htmlFor={`qr-text-${it.key}`}>Texto que se envía</Label>
              <Textarea id={`qr-text-${it.key}`} rows={3} maxLength={600} value={it.text} onChange={(e) => change(i, { text: e.target.value })} />
              <FieldError message={errors[`items.${i}.text`]} />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={it.ends_conversation} onCheckedChange={(v) => change(i, { ends_conversation: v === true })} />
              Al enviarlo, la conversación vuelve al chatbot
            </label>
            {it.text.trim() && (
              <p className="rounded-md bg-muted px-3 py-2 text-sm">
                <span className="text-xs text-muted-foreground">Vista previa: </span>
                {preview(it.text, name)}
              </p>
            )}
          </CardContent>
        </Card>
      ))}
      <FieldError message={errors.items} />

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={items.length >= MAX_QUICK_REPLIES}
          onClick={() => setItems((all) => [...all, draftOf({ label: '', text: '', ends_conversation: false })])}
        >
          <PlusIcon /> Agregar botón
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? 'Guardando…' : 'Guardar'}
        </Button>
      </div>
    </form>
  )
}
