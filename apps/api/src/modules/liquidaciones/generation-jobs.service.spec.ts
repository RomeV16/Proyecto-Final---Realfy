import { generationInline, staleGenerationMs, toGenerationJobView } from './generation-jobs.service';

describe('generation-jobs (vista y configuración)', () => {
  const base = { id: 'j1', year: 2026, month: 11, status: 'EnCurso', total: 4, processed: 1, result: null, error: null, createdAt: new Date(0) };

  afterEach(() => {
    delete process.env.GENERATION_JOB_STALE_MS;
    delete process.env.GENERATION_JOBS_INLINE;
  });

  it('CP-4640 — el avance es el porcentaje de contratos tratados y 100 al terminar', () => {
    expect(toGenerationJobView(base)).toMatchObject({ jobId: 'j1', progress: 25, total: 4, processed: 1, result: null });
    expect(toGenerationJobView({ ...base, status: 'Terminada', processed: 4 })).toMatchObject({ progress: 100 });
  });

  it('CP-4645 — sin total conocido el avance es nulo, y con total cero es 0', () => {
    expect(toGenerationJobView({ ...base, total: null }).progress).toBeNull();
    expect(toGenerationJobView({ ...base, total: 0, processed: 0 }).progress).toBe(0);
  });

  it('CP-4646 — el tiempo sin latido para dar por caída una tarea se configura y tiene un valor por defecto', () => {
    expect(staleGenerationMs()).toBe(60_000);
    process.env.GENERATION_JOB_STALE_MS = '5000';
    expect(staleGenerationMs()).toBe(5000);
    process.env.GENERATION_JOB_STALE_MS = 'abc';
    expect(staleGenerationMs()).toBe(60_000);
  });

  it('CP-4641 — la generación dentro del pedido solo se activa con GENERATION_JOBS_INLINE=1', () => {
    expect(generationInline()).toBe(false);
    process.env.GENERATION_JOBS_INLINE = '1';
    expect(generationInline()).toBe(true);
  });
});
