import React from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/usePWAInstall';

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-4 left-4 z-40 safe-bottom flex items-center gap-2 rounded-lg bg-[#f0c04a] px-3 py-2 text-xs font-semibold text-[#1a1302] shadow-lg"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      Tryb offline — aplikacja działa z pamięci urządzenia.
    </div>
  );
};
