export type PaperRequestStatus = 'open' | 'fulfillment_pending' | 'fulfilled' | 'cancelled';

export interface PublicPaperRequest {
  id: string;
  requesterDisplayName: string;
  examBoard: string;
  grade: string;
  subject: string;
  year: number | null;
  examType: string;
  sessionOrShift: string;
  setCode: string;
  examNotes: string;
  upvoteCount: number;
  status: PaperRequestStatus;
  fulfilledPaperId: string | null;
  createdAt: string;
}

export interface MyPaperRequest extends Omit<PublicPaperRequest, 'requesterDisplayName'> {
  reopenedIntoRequestId: string | null;
  cancellationReason: string | null;
  updatedAt: string;
}

export interface CreatePaperRequestInput {
  examBoard: string;
  grade: string;
  subject: string;
  year: number | null;
  examType?: string;
  sessionOrShift?: string;
  setCode?: string;
  examNotes?: string;
}

export interface FulfillRequestTarget {
  requestId: string;
  examBoard: string;
  grade: string;
  subject: string;
  year: number | null;
  examType: string;
  sessionOrShift: string;
  setCode: string;
  examNotes?: string;
}

export interface PaperRequestSpamReport {
  reportId: string;
  requestId: string;
  reason: string;
  details: string;
  status: 'pending' | 'dismissed' | 'action_taken';
  createdAt: string;
  requestSubject: string;
  requestBoard: string;
  requestGrade: string;
  requestStatus: PaperRequestStatus;
}
