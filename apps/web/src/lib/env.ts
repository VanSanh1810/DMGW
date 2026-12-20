import { z } from 'zod';

const webEnvSchema = z.object({
  NEXT_PUBLIC_API_BASE_URL: z
    .string()
    .url('NEXT_PUBLIC_API_BASE_URL must be a valid URL')
    .default('http://localhost:3001/api/v1'),
});

const parsed = webEnvSchema.safeParse({
  NEXT_PUBLIC_API_BASE_URL:
    process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3001/api/v1',
});

if (!parsed.success) {
  throw new Error(
    `Invalid web environment variables: ${parsed.error.issues.map((i) => i.message).join(', ')}`,
  );
}

export const webEnv = parsed.data;
