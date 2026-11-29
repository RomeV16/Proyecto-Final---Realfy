import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Query,
} from '@nestjs/common';
import { PipelinesService } from './pipelines.service';
import { Roles } from '../../common/auth/roles.decorator';
import { MANAGEMENT_ROLES } from '../../common/auth/role-groups';

@Controller('pipelines')
export class PipelinesController {
  constructor(private readonly pipelinesService: PipelinesService) {}

  /**
   * POST /pipelines — Create a new pipeline.
   * Admin/Gerente only.
   */
  @Roles(...MANAGEMENT_ROLES)
  @Post()
  async create(@Body() body: Record<string, any>) {
    return this.pipelinesService.create(body);
  }

  /**
   * GET /pipelines — List all pipelines for the current tenant.
   * Any authenticated user.
   */
  @Get()
  async findAll() {
    return this.pipelinesService.findAll();
  }

  /**
   * GET /pipelines/:id — Get a single pipeline with stages.
   * Any authenticated user.
   */
  @Get(':id')
  async findOne(@Param('id') id: string) {
    return this.pipelinesService.findOne(id);
  }

  /**
   * PATCH /pipelines/:id — Update pipeline fields.
   * Admin/Gerente only.
   */
  @Roles(...MANAGEMENT_ROLES)
  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: Record<string, any>) {
    return this.pipelinesService.update(id, body);
  }

  /**
   * DELETE /pipelines/:id — Remove a pipeline.
   * 409 PIPELINE_HAS_LEADS si todavía tiene interesados.
   * Admin/Gerente only.
   */
  @Roles(...MANAGEMENT_ROLES)
  @Delete(':id')
  async remove(@Param('id') id: string) {
    return this.pipelinesService.remove(id);
  }

  /**
   * POST /pipelines/:id/stages — Add a stage to a pipeline.
   * Admin/Gerente only.
   */
  @Roles(...MANAGEMENT_ROLES)
  @Post(':id/stages')
  async addStage(@Param('id') id: string, @Body() body: Record<string, any>) {
    return this.pipelinesService.addStage(id, body);
  }

  /**
   * PATCH /pipelines/:pipelineId/stages/reorder — Batch reorder stages.
   * Must be BEFORE the parameterized :stageId route to avoid NestJS matching
   * "reorder" as a stageId value.
   * Admin/Gerente only.
   */
  @Roles(...MANAGEMENT_ROLES)
  @Patch(':pipelineId/stages/reorder')
  async reorderStages(
    @Param('pipelineId') pipelineId: string,
    @Body() body: Record<string, any>,
  ) {
    return this.pipelinesService.reorderStages(pipelineId, body);
  }

  /**
   * PATCH /pipelines/:pipelineId/stages/:stageId — Update a stage.
   * Admin/Gerente only.
   */
  @Roles(...MANAGEMENT_ROLES)
  @Patch(':pipelineId/stages/:stageId')
  async updateStage(
    @Param('pipelineId') pipelineId: string,
    @Param('stageId') stageId: string,
    @Body() body: Record<string, any>,
  ) {
    return this.pipelinesService.updateStage(pipelineId, stageId, body);
  }

  /**
   * DELETE /pipelines/:pipelineId/stages/:stageId — Remove a stage.
   * Si tiene interesados hace falta `moveLeadsTo` (en el cuerpo o en la
   * consulta): la etapa a la que pasan. Sin eso responde 409 STAGE_HAS_LEADS.
   * Admin/Gerente only.
   */
  @Roles(...MANAGEMENT_ROLES)
  @Delete(':pipelineId/stages/:stageId')
  async removeStage(
    @Param('pipelineId') pipelineId: string,
    @Param('stageId') stageId: string,
    @Query('moveLeadsTo') moveLeadsTo?: string,
    @Body() body?: Record<string, any>,
  ) {
    return this.pipelinesService.removeStage(pipelineId, stageId, {
      ...body,
      ...(moveLeadsTo ? { moveLeadsTo } : {}),
    });
  }
}
