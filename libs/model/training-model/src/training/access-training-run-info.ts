import { Level } from '../level/level';
import { SandboxWaitReasonEnum } from '../enums/sandbox-wait-reason.enum';
import { TraineeSandbox } from './trainee-sandbox';

/**
 * Class containing info about accessed training run
 */
export class AccessTrainingRunInfo {
    trainingRunId!: number;
    /** The training definition the run's instance was created from. */
    trainingDefinitionId?: number;
    sandboxInstanceId?: string;
    sandboxDefinitionId?: number;
    currentLevelId!: number;
    displayedLevelId: number;
    levels: Level[] = [];
    isStepperDisplayed!: boolean;
    isPreview!: boolean;
    startTime!: Date;
    localEnvironment!: boolean;
    backwardMode!: boolean;
    isCurrentLevelAnswered!: boolean;
    instanceId?: number;
    trainingInstanceTitle?: string;
    managed?: boolean;
    /** True if the trainee has already completed the run, so trainingRunId names it and it carries no levels */
    runCompleted = false;
    /**
     * True if the run cannot be entered because its sandbox is not ready. The info then carries no levels.
     */
    waitingForSandbox = false;
    /** Why the trainee waits for the sandbox instead of entering the run, as the backend reports it */
    sandboxWaitReason?: SandboxWaitReasonEnum;
    /** The sandbox that keeps the trainee from getting one for this run, set with the BLOCKED reason */
    blockingSandbox?: TraineeSandbox;

    public get currentLevel(): Level | undefined {
        return this.levels.find((level) => level.id === this.currentLevelId);
    }

    public get displayedLevel(): Level | undefined {
        return this.levels.find((level) => level.id === this.displayedLevelId);
    }

    public get isBacktracked(): boolean {
        return this.displayedLevelId !== this.currentLevelId;
    }

    public get isLastLevelDisplayed(): boolean {
        const displayed = this.displayedLevel;
        const lastLevel = this.levels[this.levels.length - 1];
        return displayed?.id === lastLevel?.id;
    }

    public get isLastLevel(): boolean {
        const current = this.currentLevel;
        const lastLevel = this.levels[this.levels.length - 1];
        return current?.id === lastLevel?.id;
    }

    public update(
        properties: Partial<AccessTrainingRunInfo>,
    ): AccessTrainingRunInfo {
        Object.assign(this, properties);
        return this;
    }
}
