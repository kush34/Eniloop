'use client';

import type { CSSProperties } from 'react';
import { useHomeGradientPreference } from './home-gradient-preference';
import gradient from './home-gradient.module.css';

const slides = ['02', '03', '04', '05', '06', '07', '08', '09', '10'];

export function GradientBackdrop() {
  const preference = useHomeGradientPreference();
  if (!preference?.enabled || preference.intensity === 0) return null;

  return <div className={gradient.backdrop} data-scope={preference.allPages ? 'all' : 'home'} data-color={preference.color}
    style={{ '--gradient-intensity': preference.intensity / 100 } as CSSProperties} aria-hidden="true">
    {slides.map((slide, index) => <div key={slide} className={gradient.slide} style={{
      backgroundImage: `url(/brand/home-gradients/${slide}.webp)`,
      animationDelay: `${index * 14}s`,
    }}/>)}
    <div className={gradient.cover}/>
  </div>;
}
