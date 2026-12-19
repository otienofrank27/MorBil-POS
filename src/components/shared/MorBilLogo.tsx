import React from 'react';

interface MorBilLogoProps {
  compact?: boolean;
}

export const MorBilLogo: React.FC<MorBilLogoProps> = ({ compact = false }) => {
  return (
    <div className="flex items-center gap-2.5 shrink-0 select-none">
      <img
        src="/assets/aistudio/image_e1e08650.png"
        alt="MorBil POS"
        width={34}
        height={34}
        className="h-8.5 w-8.5 shrink-0 rounded-lg border border-slate-200 bg-white object-cover dark:border-slate-700"
      />
      {!compact && (
        <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-50 whitespace-nowrap">
          MorBil POS
        </span>
      )}
    </div>
  );
};
