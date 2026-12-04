/**
 * OpeningScene: the night-ward panel shown before the first Play_View
 * (design "Opening_Scene", Requirements 10.2 to 10.5, 10.11).
 * Feature: bedside-monitor
 *
 * The art is drawn for this project: a window with the moon, a dim bed
 * outline and a monitor glow; no blood, wounds, bone, fangs or skulls, and
 * nothing that shows a side. The section carries `sp-play`, so the Start
 * button gets the Play focus ring from globals.css.
 */

'use client';

import { useEffect, useRef } from 'react';
import { OPENING_START_TEXT } from '@/lib/monitorText';

export interface OpeningSceneProps {
  situationText: string;
  onStart: () => void;
}

export function OpeningScene({ situationText, onStart }: OpeningSceneProps) {
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    // Focus the Start button on mount (Requirement 10.5)
    buttonRef.current?.focus();
  }, []);

  return (
    <section
      data-part="opening-scene"
      className="sp-play flex min-h-[calc(100vh-var(--notice-h)-7rem)] flex-col items-center justify-center rounded-lg px-4 py-8"
      style={{ backgroundColor: '#1a1625' }}
    >
      {/* Night ward scene - symmetric illustration */}
      <svg
        className="w-full max-h-[40vh] mb-8"
        viewBox="0 0 400 300"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        {/* Night sky background */}
        <rect width="400" height="300" fill="#0a0515" />

        {/* Window frame */}
        <rect x="50" y="40" width="140" height="120" fill="#1a1625" stroke="#4a4458" strokeWidth="3" />
        <line x1="120" y1="40" x2="120" y2="160" stroke="#4a4458" strokeWidth="2" />
        <line x1="50" y1="100" x2="190" y2="100" stroke="#4a4458" strokeWidth="2" />

        {/* Moon through window */}
        <circle cx="120" cy="80" r="22" fill="#e8d5b7" opacity="0.9" />

        {/* Stars through window */}
        <circle cx="80" cy="60" r="1.5" fill="#ffffff" opacity="0.8" />
        <circle cx="160" cy="70" r="1.5" fill="#ffffff" opacity="0.8" />
        <circle cx="100" cy="130" r="1.5" fill="#ffffff" opacity="0.6" />
        <circle cx="145" cy="145" r="1.5" fill="#ffffff" opacity="0.6" />

        {/* Bed outline - dim and symmetric */}
        <rect x="220" y="180" width="150" height="90" fill="#2a2438" stroke="#4a4458" strokeWidth="2" />
        <rect x="220" y="175" width="150" height="10" fill="#3a3448" />
        
        {/* Pillow */}
        <ellipse cx="295" cy="195" rx="45" ry="12" fill="#3a3448" />

        {/* Monitor glow (symmetric) */}
        <rect x="250" y="140" width="90" height="25" fill="#1a3a4a" opacity="0.6" />
        <rect x="253" y="143" width="84" height="19" fill="#2a4a5a" opacity="0.8" />
        
        {/* Monitor screen lines (vital signs traces - abstract, no specific pattern) */}
        <path
          d="M 260 152 L 270 152 L 275 148 L 280 156 L 285 152 L 330 152"
          stroke="#4a7a8a"
          strokeWidth="1.5"
          fill="none"
          opacity="0.7"
        />
        <path
          d="M 260 157 L 270 157 L 273 155 L 276 159 L 279 157 L 330 157"
          stroke="#4a7a8a"
          strokeWidth="1.5"
          fill="none"
          opacity="0.5"
        />
      </svg>

      {/* Situation text */}
      <p className="text-xl text-white text-center max-w-2xl mb-8 leading-relaxed">
        {situationText}
      </p>

      {/* Start button with autofocus */}
      <button
        ref={buttonRef}
        type="button"
        data-control="opening-start"
        autoFocus
        onClick={onStart}
        className="rounded-lg bg-[#FF7A1A] px-8 py-3 text-lg font-semibold text-[#2E1A47] transition-colors hover:bg-[#FF8F3D]"
      >
        {OPENING_START_TEXT}
      </button>
    </section>
  );
}
