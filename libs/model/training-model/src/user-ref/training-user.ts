export class TrainingUser {
    id!: number;
    login!: string;
    name!: string;
    /**
     * Given name alone; absent when the user was built without name parts
     */
    givenName?: string;
    /**
     * Family name alone; absent when the user was built without name parts
     */
    familyName?: string;
    /**
     * Icon in base64 format
     */
    picture!: string;
    mail!: string;
}
