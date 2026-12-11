import Module from 'manifold-3d'

export type ManifoldKernel = Awaited<ReturnType<typeof Module>>

let kernelPromise: Promise<ManifoldKernel> | null = null

export function getKernel(): Promise<ManifoldKernel> {
  if (!kernelPromise) {
    kernelPromise = Module().then((mod) => {
      mod.setup()
      return mod
    })
  }
  return kernelPromise
}
