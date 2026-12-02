import { describe, expect, it } from 'vitest';
import { SandboxWaitReasonEnum, TraineeSandboxStateEnum } from '@crczp/training-model';
import { AccessLinearRunMapper } from './access-linear-run-mapper';
import { AccessTrainingRunDTO, SandboxAccessStateDTO } from '../../dto/training-run/access-training-run-dto';
import { AbstractLevelDTO, AbstractLevelDTOLevelTypeEnum } from '../../dto/level/abstract-level-dto';
import { BasicLevelInfoDTOLevelTypeEnum } from '../../dto/level/basic-level-info-dto';
import { TraineeSandboxDTO } from '../../dto/training-run/trainee-sandbox-dto';

const INSTANCE_ID = 11;

const BUILDING = ['FINISHED', 'RUNNING', 'IN_QUEUE'];
const BUILT = ['FINISHED', 'FINISHED', 'FINISHED'];
const FAILED = ['FINISHED', 'FAILED', 'FAILED'];

function ownSandbox(
    trainingInstanceId?: number,
    allocationStages = BUILDING,
    cleanupStages?: string[],
): TraineeSandboxDTO {
    return {
        id: 7,
        pool_id: 3,
        allocation_request: {
            id: 1,
            allocation_unit_id: 7,
            stages: allocationStages,
        },
        cleanup_request: cleanupStages
            ? { id: 2, allocation_unit_id: 7, stages: cleanupStages }
            : undefined,
        allow_remove: false,
        training_instance_id: trainingInstanceId,
        training_instance_title: trainingInstanceId
            ? 'Junior Hacker'
            : undefined,
    };
}

function waitingDto(sandboxState: SandboxAccessStateDTO | undefined): AccessTrainingRunDTO {
    return {
        training_run_id: 5,
        instance_id: INSTANCE_ID,
        training_instance_title: 'Junior Hacker',
        managed: false,
        sandbox_state: sandboxState,
        active_sandboxes: [],
        show_stepper_bar: true,
        sandbox_definition_id: 2,
    } as AccessTrainingRunDTO;
}

describe('AccessLinearRunMapper', () => {
    it('maps a run with a level as one the trainee enters', () => {
        const result = AccessLinearRunMapper.fromDTO({
            training_run_id: 5,
            instance_id: INSTANCE_ID,
            training_instance_title: 'Junior Hacker',
            managed: true,
            sandbox_instance_ref_id: 'a1b2c3',
            sandbox_definition_id: 2,
            abstract_level_dto: {
                id: 21,
                title: 'Welcome',
                order: 0,
                level_type: AbstractLevelDTOLevelTypeEnum.INFO,
                content: 'Hello',
            } as AbstractLevelDTO,
            info_about_levels: [
                {
                    id: 21,
                    order: 0,
                    title: 'Welcome',
                    level_type: BasicLevelInfoDTOLevelTypeEnum.INFO,
                },
            ],
            show_stepper_bar: true,
            start_time: new Date('2026-10-12T08:00:00Z'),
            taken_solution: null,
            taken_hints: [],
            local_environment: false,
            backward_mode: false,
        });

        expect(result.waitingForSandbox).toBe(false);
        expect(result.sandboxWaitReason).toBeUndefined();
        expect(result.currentLevelId).toBe(21);
        expect(result.managed).toBe(true);
        expect(result.trainingInstanceTitle).toBe('Junior Hacker');
    });

    it('maps a completed run without waiting for a sandbox', () => {
        const result = AccessLinearRunMapper.fromDTO({
            ...waitingDto(undefined),
            training_run_id: 138,
            run_completed: true,
        });

        expect(result.runCompleted).toBe(true);
        expect(result.trainingRunId).toBe(138);
        expect(result.waitingForSandbox).toBe(false);
        expect(result.levels).toEqual([]);
    });

    it('does not mark a run as completed unless the backend says so', () => {
        const result = AccessLinearRunMapper.fromDTO(waitingDto(undefined));

        expect(result.runCompleted).toBe(false);
    });

    it.each([
        ['PREPARING', SandboxWaitReasonEnum.PREPARING],
        ['FAILED', SandboxWaitReasonEnum.FAILED],
        ['REMOVING', SandboxWaitReasonEnum.REMOVING],
        ['MISSING', SandboxWaitReasonEnum.MISSING],
        ['REPLACED', SandboxWaitReasonEnum.REPLACED],
        ['BLOCKED', SandboxWaitReasonEnum.BLOCKED],
    ] as const)('waits for the reason the backend reports, %s', (state, reason) => {
        const result = AccessLinearRunMapper.fromDTO(waitingDto(state));

        expect(result.waitingForSandbox).toBe(true);
        expect(result.levels).toEqual([]);
        expect(result.sandboxWaitReason).toBe(reason);
    });

    it('does not guess the reason from the listed sandboxes', () => {
        const result = AccessLinearRunMapper.fromDTO({
            ...waitingDto('PREPARING'),
            active_sandboxes: [ownSandbox(99, BUILT)],
        });

        expect(result.sandboxWaitReason).toBe(SandboxWaitReasonEnum.PREPARING);
        expect(result.blockingSandbox).toBeUndefined();
    });

    it('waits for the sandbox when the backend reports no state', () => {
        const result = AccessLinearRunMapper.fromDTO(waitingDto(undefined));

        expect(result.sandboxWaitReason).toBe(SandboxWaitReasonEnum.PREPARING);
    });

    it('keeps the sandbox that blocks the trainee', () => {
        const result = AccessLinearRunMapper.fromDTO({
            ...waitingDto('BLOCKED'),
            blocking_sandbox: ownSandbox(99, BUILDING),
        });

        expect(result.blockingSandbox?.trainingInstanceId).toBe(99);
        expect(result.blockingSandbox?.trainingInstanceTitle).toBe('Junior Hacker');
        expect(result.blockingSandbox?.state).toBe(TraineeSandboxStateEnum.BUILDING);
    });

    it('waits without a run when another sandbox blocks the trainee', () => {
        const dto = waitingDto('BLOCKED');
        delete dto.training_run_id;

        const result = AccessLinearRunMapper.fromDTO(dto);

        expect(result.trainingRunId).toBeUndefined();
        expect(result.sandboxWaitReason).toBe(SandboxWaitReasonEnum.BLOCKED);
    });
});
