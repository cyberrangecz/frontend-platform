import { AccessTrainingRunInfo, SandboxWaitReasonEnum, TrainingLevel } from '@crczp/training-model';
import { AbstractLevelDTOLevelTypeEnum } from '../../dto/level/abstract-level-dto';
import {
    AccessTrainingRunDTO,
    SandboxAccessStateDTO,
} from '../../dto/training-run/access-training-run-dto';
import { LevelMapper } from '../level/level-mapper';
import { TraineeSandboxMapper } from './trainee-sandbox-mapper';

const SANDBOX_WAIT_REASONS: Record<SandboxAccessStateDTO, SandboxWaitReasonEnum> = {
    READY: SandboxWaitReasonEnum.PREPARING,
    PREPARING: SandboxWaitReasonEnum.PREPARING,
    FAILED: SandboxWaitReasonEnum.FAILED,
    REMOVING: SandboxWaitReasonEnum.REMOVING,
    MISSING: SandboxWaitReasonEnum.MISSING,
    REPLACED: SandboxWaitReasonEnum.REPLACED,
    BLOCKED: SandboxWaitReasonEnum.BLOCKED,
};

export class AccessLinearRunMapper {
    static fromDTO(dto: AccessTrainingRunDTO): AccessTrainingRunInfo {
        const result = new AccessTrainingRunInfo();
        result.trainingRunId = dto.training_run_id;
        result.instanceId = dto.instance_id;
        result.trainingDefinitionId = dto.definition_id;
        result.trainingInstanceTitle = dto.training_instance_title;
        result.managed = dto.managed;
        result.sandboxInstanceId = dto.sandbox_instance_ref_id;
        result.sandboxDefinitionId = dto.sandbox_definition_id;
        if (dto.run_completed) {
            result.runCompleted = true;
            return result;
        }
        if (!dto.abstract_level_dto) {
            result.waitingForSandbox = true;
            result.sandboxWaitReason =
                SANDBOX_WAIT_REASONS[dto.sandbox_state] ??
                SandboxWaitReasonEnum.PREPARING;
            if (dto.blocking_sandbox) {
                result.blockingSandbox = TraineeSandboxMapper.fromDTO(
                    dto.blocking_sandbox,
                );
            }
            return result;
        }

        const currentLevel = LevelMapper.fromDTO(dto.abstract_level_dto);
        result.localEnvironment = dto.local_environment;
        result.backwardMode = dto.backward_mode;
        result.startTime = new Date(dto.start_time);
        result.isStepperDisplayed = dto.show_stepper_bar;
        result.isCurrentLevelAnswered = dto.level_answered;
        result.currentLevelId = currentLevel.id;
        result.displayedLevelId = result.currentLevelId;
        result.levels = LevelMapper.fromBasicDTOs(dto.info_about_levels);

        if (
            dto.taken_solution &&
            dto.abstract_level_dto.level_type === AbstractLevelDTOLevelTypeEnum.TRAINING
        ) {
            (currentLevel as TrainingLevel).solution = dto.taken_solution;
        }
        if (
            dto.taken_hints &&
            dto.taken_hints.length > 0 &&
            dto.abstract_level_dto.level_type === AbstractLevelDTOLevelTypeEnum.TRAINING
        ) {
            (currentLevel as TrainingLevel).hints = (
                currentLevel as TrainingLevel
            ).hints.map((hint) => {
                const takenHint = dto.taken_hints.find(
                    (th) => th.id === hint.id,
                );
                if (takenHint) {
                    hint.content = takenHint.content;
                }
                return hint;
            });
        }

        result.levels = result.levels.map((level) => {
            if (level.id === currentLevel.id) {
                return currentLevel;
            }
            return level;
        });

        return result;
    }
}
