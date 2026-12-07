import React, { useEffect, useState } from 'react';
import { animate, useReducedMotion } from 'framer-motion';
import { useLive } from '../../contexts/LiveThemeContext';

interface AnimatedNumberProps {
  value: number;
  formatter?: (val: number) => string;
  duration?: number;
  className?: string;
}

export const AnimatedNumber: React.FC<AnimatedNumberProps> = React.memo(
  ({
    value,
    formatter = (v: number) => v.toFixed(0),
    duration = 0.45,
    className = '',
  }: AnimatedNumberProps) => {
    const shouldReduceMotion = useReducedMotion();
    const { isLive } = useLive();
    const [displayValue, setDisplayValue] = useState<number>(value);

    useEffect(() => {
      // Rule 7: When Live Theme is ON, NEVER animate money / P&L / R / score numbers.
      // Always display final value immediately. When OFF, preserve classic behavior.
      if (isLive || shouldReduceMotion || Math.abs(displayValue - value) < 0.001) {
        setDisplayValue(value);
        return;
      }

      const controls = animate(displayValue, value, {
        duration,
        ease: [0.16, 1, 0.3, 1],
        onUpdate: (latest) => {
          setDisplayValue(latest);
        },
      });

      return () => {
        controls.stop();
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [value, isLive, shouldReduceMotion, duration]);

    return (
      <span className={`tabular-nums ${className}`}>
        {formatter(isLive ? value : displayValue)}
      </span>
    );
  }
);

AnimatedNumber.displayName = 'AnimatedNumber';
