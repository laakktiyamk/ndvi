import { useEffect } from 'react';
import { useAuthStore } from '../store/authStore';
import { getUserSettings } from '../services/authService';

/**
 * Hakee käyttäjän asetukset backendistä aina, kun token vaihtuu
 * (kirjautuminen tai sovelluksen käynnistys tallennetulla tokenilla).
 *
 * @remarks
 * Virhetilanteessa pidetään persistoitu tai oletusarvo, koska asetus
 * vaikuttaa vain näkymän suodatukseen eikä estä sovelluksen käyttöä.
 */
export function useSyncUserSettings(): void {
  const token = useAuthStore(s => s.token);
  const setMinClearFraction = useAuthStore(s => s.setMinClearFraction);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;

    getUserSettings()
      .then(res => {
        if (!cancelled) setMinClearFraction(res.data.minClearFraction);
      })
      .catch(() => {
        /* pidetään nykyinen arvo */
      });

    return () => { cancelled = true; };
  }, [token, setMinClearFraction]);
}