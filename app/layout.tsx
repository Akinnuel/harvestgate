import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'HarvestGate | Agentic harvest coordination (demo)',
  description:
    'Mobile-first dummy-data demo: an agentic tomato harvest coordinator that answers whether the plant will have supply, runs calls, aggregates trucks, and assigns gate slots.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
