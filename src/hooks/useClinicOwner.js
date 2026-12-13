import { useState, useEffect } from "react";
import { useAuth } from "../context/AuthContext";
import { supabase } from "../lib/supabase";

const INITIAL_STATE = {
  loading: true,
  isUnipersonalClinic: false,
  ownerProfileId: null,
  ownerDoctorId: null,
  ownerFullName: null,
  ownerSpecialty: null,
  hasOwnerDoctor: false,
};

const EMPTY_STATE = { ...INITIAL_STATE, loading: false };

export function useClinicOwner() {
  const { profile } = useAuth();
  const [state, setState] = useState(INITIAL_STATE);

  useEffect(() => {
    const clinicId = profile?.clinic_id;
    if (!clinicId) {
      setState(EMPTY_STATE);
      return;
    }

    let cancelled = false;

    const fetchOwner = async () => {
      setState(prev => ({ ...prev, loading: true }));

      const { data: ownerStaff, error: staffError } = await supabase
        .from('staff')
        .select('id, profiles!staff_id_fkey(full_name)')
        .eq('clinic_id', clinicId)
        .eq('role', 'OWNER')
        .maybeSingle();

      if (cancelled) return;

      if (staffError) {
        console.error('Error al obtener datos de la clínica:', staffError.message);
        setState(EMPTY_STATE);
        return;
      }

      if (!ownerStaff) {
        setState(EMPTY_STATE);
        return;
      }

      const ownerProfileId = ownerStaff.id;
      const ownerFullName = ownerStaff.profiles?.full_name || null;

      const { data: ownerDoctor, error: doctorError } = await supabase
        .from('doctors')
        .select('id, specialty')
        .eq('id', ownerProfileId)
        .maybeSingle();

      if (cancelled) return;

      if (doctorError) {
        console.error('Error al obtener ficha médica del propietario:', doctorError.message);
      }

      setState({
        loading: false,
        isUnipersonalClinic: true,
        ownerProfileId,
        ownerDoctorId: ownerDoctor?.id || null,
        ownerFullName,
        ownerSpecialty: ownerDoctor?.specialty || null,
        hasOwnerDoctor: !!ownerDoctor?.id,
      });
    };

    fetchOwner();

    return () => { cancelled = true; };
  }, [profile?.clinic_id]);

  return state;
}
