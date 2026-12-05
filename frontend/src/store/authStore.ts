import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { useAppStore } from './appStore';
import type { MinClearFraction } from '../services/authService';

interface User {
  id: string;
  email: string;
  username: string;
}

/** Oletusraja, sama kuin backendissä. */
export const DEFAULT_MIN_CLEAR_FRACTION: MinClearFraction = 0.95;

interface AuthState {
  token: string | null;
  user: User | null;
  isAuthenticated: boolean;
  /** Pellon pilvettömän osuuden alaraja, jota pienemmät päivät piilotetaan. */
  minClearFraction: MinClearFraction;
  setAuth: (token: string, user: User) => void;
  setMinClearFraction: (value: MinClearFraction) => void;
  logout: () => void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      token: null,
      user: null,
      isAuthenticated: false,
      minClearFraction: DEFAULT_MIN_CLEAR_FRACTION,
      setAuth: (token, user) => set({ token, user, isAuthenticated: true }),
      setMinClearFraction: (value) => set({ minClearFraction: value }),
      logout: () => {
        useAppStore.getState().resetFields();
        set({
          token: null,
          user: null,
          isAuthenticated: false,
          minClearFraction: DEFAULT_MIN_CLEAR_FRACTION,
        });
      },
    }),
    { name: 'auth-storage' }
  )
);