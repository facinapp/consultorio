/** Cliente HTTP mínimo do facin-consultorio (fetch + JSON). */

const TOKEN_KEY = "facin_token";
const TENANT_KEY = "facin_tenant";

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string | null, tenant?: string): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
    if (tenant) localStorage.setItem(TENANT_KEY, tenant);
  } catch { /* sem storage — segue sem sessão */ }
}

export function getTenant(): string | null {
  try {
    return localStorage.getItem(TENANT_KEY);
  } catch {
    return null;
  }
}

const SEM_TENANT = [
  "/api/auth/login",
  "/api/auth/cadastro",
  "/api/auth/google",
  "/api/owner/login",
  "/api/owner/setup",
  "/api/owner/status",
  "/api/public/",
  "/api/health",
];

function enviaTenant(path: string): boolean {
  if (!path.startsWith("/api/")) return false;
  return !SEM_TENANT.some((prefixo) => path.startsWith(prefixo));
}

/** Mensagem de falha em PT-BR. Texto cru do navegador ou do banco não chega na tela. */
export function textoErro(e: unknown): string {
  const bruto = e instanceof Error ? e.message.trim() : "";
  if (!bruto) return "Sem conexão. Tente de novo.";
  if (/failed to fetch|networkerror|load failed|network request failed|unexpected token|internal server error|^unauthorized$|^forbidden$|^not found$|^bad request$|sqlite|constraint failed|syntax error/i.test(bruto)) {
    return /failed to fetch|networkerror|load failed|network request failed/i.test(bruto)
      ? "Sem conexão. Tente de novo."
      : "Não foi possível concluir. Tente de novo.";
  }
  return bruto;
}

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  const tenant = getTenant();
  if (tenant && enviaTenant(path)) headers["x-facin-tenant"] = tenant;
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (e) {
    throw new Error(textoErro(e));
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (data as { error?: string }).error;
    if (msg) throw new Error(textoErro(new Error(msg)));
    if (res.status === 401) throw new Error("Login necessário.");
    throw new Error("Não foi possível concluir. Tente de novo.");
  }
  return data as T;
}

export interface TipoConsulta {
  id: number;
  name: string;
  description: string;
  duration: number;
  price: number;
  capacidade: number;
  color: string;
  category: string;
}

/** @deprecated use TipoConsulta */
export type Aula = TipoConsulta;

export interface Profissional {
  id: number;
  name: string;
  title: string;
  email?: string;
  registro?: string;
  color?: string;
  comissao_percent?: number;
}

export interface Paciente {
  id: number;
  name: string;
  email: string;
  phone: string;
  nao_receber_whatsapp?: number;
  /** Quando o próprio paciente aceitou o termo (UTC). Vazio = sem consentimento. */
  consentimento_em?: string;
}

export interface Agendamento {
  id: number;
  identifier: string;
  paciente_id: number;
  tipo_id: number;
  profissional_id: number;
  scheduled_date: string;
  start_time: string;
  end_time: string;
  status: string;
  origem: string;
  observacoes: string;
  termo_aceito: number;
  total: number;
  forma_pagamento: string;
  comissao_valor: number;
  sinal_valor: number;
  sinal_status: string;
  paciente_name?: string;
  paciente_phone?: string;
  tipo_name?: string;
  profissional_name?: string;
}

export interface FilaItem {
  id: number;
  agendamento_id: number;
  identifier: string;
  paciente_name: string;
  paciente_phone: string;
  tipo: string;
  janela_min: number | null;
  mensagem: string;
  enviar_apos: string;
  status: string;
  whatsapp_link: string;
  scheduled_date: string;
  start_time: string;
}
