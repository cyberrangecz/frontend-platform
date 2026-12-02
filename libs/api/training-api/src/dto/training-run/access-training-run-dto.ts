import {AbstractLevelDTO} from '../level/abstract-level-dto';
import {BasicLevelInfoDTO} from '../level/basic-level-info-dto';
import {HintDTO} from '../level/training/hint-dto';
import {TraineeSandboxDTO} from './trainee-sandbox-dto';

/**
 * Where the sandbox of the run stands, as the training service reports it. READY is also sent
 * when the service cannot tell.
 */
export type SandboxAccessStateDTO =
    | 'READY'
    | 'PREPARING'
    | 'FAILED'
    | 'REMOVING'
    | 'MISSING'
    | 'REPLACED'
    | 'BLOCKED';

/**
 * The run's current level, or none while the sandbox the trainee allocates for themselves is not
 * ready, or none when the trainee has already completed the run.
 */
export interface AccessTrainingRunDTO {
    abstract_level_dto?: AbstractLevelDTO;
    info_about_levels?: BasicLevelInfoDTO[];
    /**
     * The latest completed run when run_completed is set. Absent when another sandbox of the
     * trainee keeps them from getting a run.
     */
    training_run_id?: number;
    definition_id?: number;
    sandbox_instance_ref_id: string;
    sandbox_definition_id: number;
    show_stepper_bar: boolean;
    start_time: Date;
    taken_solution: string;
    taken_hints: HintDTO[];
    local_environment: boolean;
    backward_mode: boolean;
    level_answered?: boolean;
    instance_id?: number;
    training_instance_title?: string;
    managed?: boolean;
    allow_allocate?: boolean;
    /** Absent for a local environment and when the run is completed */
    sandbox_state?: SandboxAccessStateDTO;
    /** Set with the BLOCKED state, unless the sandbox service could not list the sandboxes */
    blocking_sandbox?: TraineeSandboxDTO;
    active_sandboxes?: TraineeSandboxDTO[];
    /** True if the trainee has a completed run of the instance and no running one */
    run_completed?: boolean;
}
