import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'HarvestGate | Agentic harvest coordination (demo)',
  description:
    'Fireworks Buildathon demo: an agentic phone coordinator for rural outgrower harvest forecasting, truck aggregation, gate slots, and loyalty rewards. All data is dummy.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
