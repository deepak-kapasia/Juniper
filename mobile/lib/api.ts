import { useAuth } from "@clerk/clerk-expo";
import axios from "axios";
import { useMemo } from "react";
import { Platform } from "react-native";

const localHost = Platform.OS === "android" ? "10.0.2.2" : "localhost";
const baseURL = process.env.EXPO_PUBLIC_API_URL || `http://${localHost}:3000/api`;

export const useApi = () => {
  const { getToken } = useAuth();
  return useMemo(() => {
    const api = axios.create({ baseURL, timeout: 15000 });
    api.interceptors.request.use(async (config) => {
      const token = await getToken();
      if (token) config.headers.Authorization = `Bearer ${token}`;
      return config;
    });
    return api;
  }, [getToken]);
};
