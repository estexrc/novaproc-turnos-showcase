import { Button } from './ui/index.jsx';
import { ExternalLink } from 'lucide-react';

const SISA_URL = 'https://www.argentina.gob.ar/salud/buscador-nacional-de-profesionales-de-la-salud';

export function SisaVerifyButton({ dni, disabled }) {
  const handleClick = () => {
    // SISA no acepta query params para pre-rellenar. Se abre la página y el Admin
    // tipea el DNI manualmente para contrastar con los datos del formulario.
    window.open(SISA_URL, '_blank', 'noopener,noreferrer');
  };

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={handleClick}
      disabled={disabled}
      className="gap-2 shrink-0"
    >
      <ExternalLink size={14} />
      Verificar en SISA{dni ? ` (DNI ${dni})` : ''}
    </Button>
  );
}
