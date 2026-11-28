import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { QuickRepliesPanel } from '@/pages/bot-quick-replies'
import { mockApi } from '@/test/server'

describe('Botones de respuesta rápida del chatbot', () => {
  it('se agregan, se ordenan, se quitan y se guardan en ese orden', async () => {
    const server = mockApi({
      'GET /panel/bots/b1/quick-replies': {
        body: {
          quick_replies: {
            business_name: 'La Sede',
            items: [
              { id: 'q1', label: 'Saludo', text: 'Hola, soy {operador}', ends_conversation: false },
              { id: 'q2', label: 'Finalizar', text: 'Chao', ends_conversation: true },
            ],
          },
        },
      },
      'PUT /panel/bots/b1/quick-replies': { body: { quick_replies: { business_name: 'La Sede', items: [] } } },
    })
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <QuickRepliesPanel botId="b1" />
      </QueryClientProvider>,
    )

    expect(await screen.findByDisplayValue('Saludo')).toBeInTheDocument()
    expect(screen.getByText('Hola, soy Camila')).toBeInTheDocument() // vista previa con datos de ejemplo

    await userEvent.click(screen.getByRole('button', { name: /Agregar botón/ }))
    const labels = screen.getAllByLabelText('Nombre del botón')
    await userEvent.type(labels[2], 'Horario')
    await userEvent.type(screen.getAllByLabelText('Texto que se envía')[2], 'De 8 a 18')
    // El nuevo sube al primer lugar y se quita «Finalizar».
    await userEvent.click(screen.getAllByRole('button', { name: 'Subir' })[2])
    await userEvent.click(screen.getAllByRole('button', { name: 'Subir' })[1])
    await userEvent.click(screen.getByRole('button', { name: 'Quitar Finalizar' }))

    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(server.find('PUT', '/panel/bots/b1/quick-replies')).toHaveLength(1))
    expect(server.find('PUT', '/panel/bots/b1/quick-replies')[0].body).toEqual({
      business_name: 'La Sede',
      items: [
        { label: 'Horario', text: 'De 8 a 18', ends_conversation: false },
        { label: 'Saludo', text: 'Hola, soy {operador}', ends_conversation: false },
      ],
    })
  })
})
