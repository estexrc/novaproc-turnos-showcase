import { Link } from 'react-router-dom';
import { Card } from '../components/ui';
import { ArrowLeft, FileText } from 'lucide-react';
import { TerminosContent } from '../content/legal/terminos';
import { PrivacidadContent } from '../content/legal/privacidad';
import { AvisoPacienteContent } from '../content/legal/aviso-paciente';
import { CookiesContent } from '../content/legal/cookies';

const DOCS = {
  terminos: TerminosContent,
  privacidad: PrivacidadContent,
  'aviso-paciente': AvisoPacienteContent,
  cookies: CookiesContent,
};

export default function LegalPage({ doc }) {
  const Content = DOCS[doc];

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 p-6">
      <Card className="max-w-2xl w-full p-8 space-y-6 glass shadow-2xl">
        <div className="w-12 h-12 gradient-brand rounded-2xl flex items-center justify-center mx-auto shadow-lg">
          <FileText className="text-white" size={24} />
        </div>

        <Content />

        <div className="text-center pt-2">
          <Link
            to="/login"
            className="inline-flex items-center gap-1.5 text-xs text-slate-400 font-semibold hover:text-slate-600 transition-colors"
          >
            <ArrowLeft size={13} /> Volver
          </Link>
        </div>
      </Card>
    </div>
  );
}
