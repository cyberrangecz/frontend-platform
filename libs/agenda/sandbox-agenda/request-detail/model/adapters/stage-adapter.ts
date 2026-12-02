import { RequestStage } from '@crczp/sandbox-model';

export interface StageAdapter extends RequestStage {
    logoSrc: string;
    title: string;
    hasDetail: boolean;
    hasError: boolean;
    /** True when the stage failed only because a stage executed before it had failed. */
    failedByEarlierStage?: boolean;
    detailDisabled: boolean;
    repoUrl?: string;
    rev?: string;
}
