import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ClientAppPanel } from '@/components/client-app-panel'
import type { Client } from '@/lib/types'
import { mockApi } from '@/test/server'

// En jsdom no hay canvas: el icono «generado» lleva el color de fondo en el nombre para saber con cuál se guardó.
vi.mock('@/lib/image', () => ({
  appIconPng: vi.fn(async (_file: File, background: string) => new File(['png'], `icono-${background}.png`, { type: 'image/png' })),
}))

const CLIENT = { id: 'c1', name: 'Don Porko', slug: 'don-porko', app_icon_version: null } as unknown as Client

describe('Icono de la app del cliente', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('muestra cómo queda con el fondo elegido y solo lo guarda al tocar «Guardar icono»', async () => {
    let n = 0
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => `blob:vista-${++n}`), revokeObjectURL: vi.fn() }))
    const server = mockApi({
      'GET /panel/branding': { body: { name: 'PixelApp', client_id: null, slug: null, color: null, icon_url: '/app-icon.png', app_domain: 'apps.test' } },
      'PUT /panel/clients/c1/app-icon': { body: { ok: true } },
      'GET /panel/clients/c1': { body: { client: CLIENT } },
    })
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <ClientAppPanel client={CLIENT} />
      </QueryClientProvider>,
    )

    // Elegir el logo no lo sube: aparece la vista previa, el color de fondo y «Guardar icono».
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!
    await userEvent.upload(input, new File(['logo'], 'logo.png', { type: 'image/png' }))
    expect(await screen.findByRole('button', { name: 'Guardar icono' })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByAltText('Vista previa del icono nuevo')).toHaveAttribute('src', 'blob:vista-1'))
    expect(server.find('PUT', '/panel/clients/c1/app-icon')).toHaveLength(0)

    // Cambiar el color actualiza la vista previa.
    fireEvent.input(screen.getByLabelText('Color de fondo'), { target: { value: '#ff0000' } })
    await waitFor(() => expect(screen.getByAltText('Vista previa del icono nuevo')).toHaveAttribute('src', 'blob:vista-2'))

    await userEvent.click(screen.getByRole('button', { name: 'Guardar icono' }))
    await waitFor(() => expect(server.find('PUT', '/panel/clients/c1/app-icon')).toHaveLength(1))
    const sent = server.find('PUT', '/panel/clients/c1/app-icon')[0].body as FormData
    expect((sent.get('file') as File).name).toBe('icono-#ff0000.png')
    // Guardado: vuelve a «Subir icono» y la vista previa se suelta.
    expect(await screen.findByRole('button', { name: 'Subir icono' })).toBeInTheDocument()
  })
})
