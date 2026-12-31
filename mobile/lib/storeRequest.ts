import axios, { type AxiosRequestConfig } from "axios";

export type Session = { getToken: () => Promise<string | null> };
const api = axios.create({ baseURL: process.env.EXPO_PUBLIC_CATALOG_URL, timeout: 70000 });

export async function storeRequest<T>(
  session: Session,
  options: Pick<AxiosRequestConfig, "url" | "signal" | "method" | "data">,
) {
  const token = await session.getToken();
  if (!token) throw new Error("Session expired");
  const { data } = await api.request<T>({
    ...options,
    headers: { Authorization: `Bearer ${token}` },
  });
  return data;
}
