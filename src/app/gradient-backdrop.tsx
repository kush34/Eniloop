'use client';

import { useId, type CSSProperties } from 'react';
import { useHomeGradientPreference } from './home-gradient-preference';
import gradient from './home-gradient.module.css';

type Ribbon = {
  outline: string;
  axis: [number, number, number, number];
  stops: [number, string][];
};

type Frame = { name: string; background?: string; blur: number; ribbons: Ribbon[] };

// Closed curves give each ribbon its own width and taper along the bends.
const cover: Frame = {
  name: 'copper-wave', blur: 11, ribbons: [{
    outline: 'M 16 143 C 48 122 73 143 113 114 C 155 82 169 53 218 37 C 278 17 319 37 337 94 C 321 114 300 79 254 73 C 198 65 171 105 135 133 C 97 165 39 181 16 143 Z',
    axis: [18, 149, 331, 50],
    stops: [[0, '#8b482f'], [.29, '#49291e'], [.51, '#664030'], [.8, '#d46a43'], [.91, '#fa875b'], [1, '#a75535']],
  }],
};

const slides: Frame[] = [
  {
    name: 'right-hook', blur: 13, ribbons: [{
      outline: 'M -20 205 C 103 198 182 177 243 138 C 282 113 305 78 282 55 C 268 41 231 34 193 23 C 270 3 331 23 344 58 C 362 117 282 166 239 186 C 164 220 68 227 -20 219 Z',
      axis: [42, 220, 321, 46],
      stops: [[0, '#482518'], [.51, '#783722'], [.76, '#ad4d2f'], [.95, '#e1754b'], [1, '#a94f32']],
    }],
  },
  {
    name: 'low-sweep', blur: 10, ribbons: [{
      outline: 'M -18 143 C 53 136 72 164 127 162 C 225 160 249 117 375 117 L 375 169 C 277 167 204 185 126 183 C 62 181 21 166 -18 175 Z',
      axis: [0, 159, 359, 141],
      stops: [[0, '#a64e34'], [.31, '#6d3627'], [.58, '#874332'], [1, '#e9754e']],
    }],
  },
  {
    name: 'left-arch', blur: 13, ribbons: [{
      outline: 'M 17 193 C -13 149 -14 107 11 78 C 56 26 152 7 216 12 C 253 13 288 23 324 37 C 251 33 223 26 173 36 C 94 52 47 93 38 132 C 32 152 30 174 17 193 Z',
      axis: [8, 106, 317, 35],
      stops: [[0, '#ef7950'], [.26, '#ba583b'], [.58, '#8a422e'], [1, '#552e23']],
    }],
  },
  {
    name: 'right-rise', blur: 13, ribbons: [{
      outline: 'M -18 167 C 71 168 147 165 220 138 C 279 115 302 82 324 34 L 355 8 C 382 64 355 124 313 148 C 238 194 116 205 25 191 Z',
      axis: [24, 184, 349, 80],
      stops: [[0, '#3b2119'], [.44, '#6e3221'], [.73, '#9e482c'], [.95, '#fb8557'], [1, '#c4603a']],
    }],
  },
  {
    name: 'diagonal-streak', blur: 14, ribbons: [{
      outline: 'M 21 182 C 60 148 101 116 163 84 C 219 55 284 15 322 30 C 366 47 332 80 296 95 C 221 127 153 154 92 174 C 54 186 35 191 21 182 Z',
      axis: [28, 181, 321, 50],
      stops: [[0, '#492619'], [.36, '#6d3424'], [.73, '#a85234'], [.91, '#e6754b'], [1, '#cc5f3e']],
    }],
  },
  {
    name: 'lower-hook', blur: 15, ribbons: [{
      outline: 'M 26 152 C 80 134 152 147 190 123 C 230 101 204 68 232 41 C 266 9 325 24 346 71 C 319 82 288 60 267 86 C 253 105 276 145 243 159 C 181 187 57 180 26 152 Z',
      axis: [60, 155, 320, 45],
      stops: [[0, '#723725'], [.37, '#9f4a30'], [.59, '#67382580'], [.78, '#a05237'], [.94, '#f77e55'], [1, '#b55a3d']],
    }],
  },
  {
    name: 'upper-wave', background: '#000', blur: 9, ribbons: [{
      outline: 'M -20 73 C 14 51 57 75 105 50 C 142 30 166 -10 223 -14 C 286 -25 322 -8 379 7 L 379 70 C 326 59 297 35 257 31 C 201 27 180 55 151 84 C 109 126 42 138 -14 105 Z',
      axis: [27, 100, 343, 5],
      stops: [[0, '#b65a2a'], [.14, '#de7935'], [.38, '#6e4334'], [.59, '#dfa086'], [.75, '#a85934'], [.89, '#747671'], [1, '#eeb27d']],
    }],
  },
  {
    name: 'split-wave', background: '#000', blur: 8, ribbons: [{
      outline: 'M -19 -8 C 8 13 17 38 48 51 C 86 67 124 52 139 85 C 136 113 55 119 15 91 C -8 76 -19 66 -23 56 Z',
      axis: [9, 23, 79, 112],
      stops: [[0, '#402923'], [.54, '#8f5639'], [.85, '#d2763b'], [1, '#bf622d']],
    }, {
      outline: 'M 177 217 C 219 190 262 158 304 157 C 335 155 352 168 378 180 L 380 226 Z',
      axis: [221, 205, 359, 174],
      stops: [[0, '#6d5b4d'], [.53, '#dbbc8e'], [.78, '#d7b083'], [.89, '#8a9897'], [1, '#d69867']],
    }],
  },
  {
    name: 'rising-wave', background: '#000', blur: 9, ribbons: [{
      outline: 'M 9 174 C 13 125 76 77 125 67 C 162 60 172 61 208 43 C 246 22 265 -9 291 -25 L 348 -12 C 320 47 294 69 254 90 C 213 110 174 109 141 130 C 94 156 71 202 26 211 Z',
      axis: [24, 177, 313, 0],
      stops: [[0, '#77412a'], [.18, '#df7736'], [.42, '#70412db0'], [.58, '#cc8b72'], [.82, '#e97634'], [.92, '#bc805e'], [1, '#82918f']],
    }],
  },
];

function GradientFrame({ frame, className, style }: { frame: Frame; className: string; style?: CSSProperties }) {
  const id = useId();
  const blurId = `${id}-blur`;

  return <svg className={className} style={style} viewBox="0 0 360 202.5" focusable="false">
    <defs>
      <filter id={blurId} x="-72" y="-72" width="504" height="346.5" filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
        <feGaussianBlur stdDeviation={frame.blur}/>
      </filter>
      {frame.ribbons.map(({ axis: [x1, y1, x2, y2], stops }, index) =>
        <linearGradient key={index} id={`${id}-${index}`} x1={x1} y1={y1} x2={x2} y2={y2} gradientUnits="userSpaceOnUse">
          {stops.map(([offset, color]) => <stop key={offset} offset={offset} stopColor={color}/>)}
        </linearGradient>
      )}
    </defs>
    <rect width="360" height="202.5" fill={frame.background ?? '#101012'}/>
    <g filter={`url(#${blurId})`}>
      {frame.ribbons.map(({ outline }, index) => <path key={outline} d={outline} fill={`url(#${id}-${index})`}/>)}
    </g>
  </svg>;
}

export function GradientBackdrop() {
  const preference = useHomeGradientPreference();
  if (!preference?.enabled || preference.intensity === 0) return null;

  return <div className={gradient.backdrop} data-scope={preference.allPages ? 'all' : 'home'} data-color={preference.color}
    style={{ '--gradient-intensity': preference.intensity / 100 } as CSSProperties} aria-hidden="true">
    {slides.map((frame, index) => <GradientFrame key={frame.name} frame={frame} className={gradient.slide} style={{
      animationDelay: `${index * 14}s`,
    }}/>)}
    <GradientFrame frame={cover} className={gradient.cover}/>
  </div>;
}
