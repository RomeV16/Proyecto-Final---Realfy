'use client';

import { useParams } from 'next/navigation';
import { ContractEdit } from '@/components/contracts/contract-edit';

export default function ContractEditPage() {
  const params = useParams();
  return <ContractEdit contractId={params.id as string} />;
}
