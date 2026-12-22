---
layout: post
title: "CrystalGenBench: benchmarking crystal generative models for physically viable prototype discovery"
date: 2026-12-14 14:01:37 +00:00
image: images/2026/CrystalGenBench.png
categories: 2026_research
author: Ze-Feng Gao
authors: "Ke-Xin Pang*, <strong>Ze-Feng Gao*<sup>#</sup></strong>, Zhong-Yi Lu<sup>#</sup>, Yan Gao<sup>#</sup>"
venue: "arXiv"
preprint: true
paper: /pdfs/2026/CrystalGenBench.pdf
arxiv: https://arxiv.org/abs/2612.22296
code: https://github.com/KeXin-Pang/CrystalGenBench
data: https://github.com/KeXin-Pang/CrystalGenBench/releases/tag/v0.1.0
link: https://crstalbench.cn/
link_label: Leaderboard
news: "发布 CrystalGenBench 预印本，评测 12 种晶体生成模型发现新结构原型的能力"
---
CrystalGenBench compares 12 generative models trained on 1.16 million Crystoria structures with a conventional method based on atomic substitution and relaxation. It measures how many distinct crystal prototypes pass the same energy and phonon tests, how diverse they are and how likely they are to be synthesizable. When the time needed to evaluate candidates is included, discovery productivity varies by more than a factor of 40 across models.
